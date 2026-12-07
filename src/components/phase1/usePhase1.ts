import { useMemo } from 'react';
import type { useAdvisorState } from '@/hooks/useAdvisorState';
import { evaluateLeverageBox, type LeverageAssetKey, type LeverageBox } from '@/lib/phase1/leverage';
import { evaluateMacroGate } from '@/lib/phase1/macroGate';
import { evaluateSmartTiming } from '@/lib/phase1/smartTiming';
import { evaluateBuyTimer, isMondayInZone } from '@/lib/phase6/buyTimer';
import { planProfitDrip } from '@/lib/phase6/profitDrip';
import { buildTodayVerdict } from '@/lib/phase1/today';
import { planSnowball } from '@/lib/phase1/snowball';
import { suggestBatchTransfers } from '@/lib/phase1/batchTransfers';
import { useLiveApy } from './useLiveApy';
import { aaveAccountMetrics, multiCollateralView } from '@/lib/phase7/aaveAccount';
import { planLoanShift } from '@/lib/phase7/loanShifter';

export type Advisor = ReturnType<typeof useAdvisorState>;

export const DEFI_SHARE = 0.33;

/** Derives all Phase 1 view models from the advisor state (pure, memoized). */
export function usePhase1(a: Advisor) {
  const m = a.marketCache;
  const assets = m?.payload?.assets;
  const btcPx = m?.btc_price_usd ?? null;
  const { kaminoBorrow, shifter } = useLiveApy();
  // Phase 7: live Aave V3 (Arbitrum) account — Smart Wallet from Settings, else the main Arbitrum address
  const liveAave = a.walletDrift.latestDefiSaver;
  const liveWstEth = liveAave?.collateralWstEth ?? 0;

  const gate = useMemo(
    () => evaluateMacroGate(btcPx, m?.btc_200w_sma ?? null, a.cycle.above200wSma),
    [btcPx, m?.btc_200w_sma, a.cycle.above200wSma],
  );
  const smartTiming = useMemo(() => evaluateSmartTiming(new Date()), []);

  const leverageBoxes = useMemo(() => {
    const orderUsd = (sym: string) => a.execution.orders.find((o) => o.asset.symbol === sym)?.totalUsd ?? 0;
    const px = (sym: 'wstETH' | 'SOL') => assets?.[sym]?.price_usd ?? null;
    const apy = a.leverage.aaveUsdcBorrowApy ?? null;
    const sBtc = a.cycle.sBtc;
    const heldQty = (sym: 'BTC' | 'wstETH' | 'SOL') => a.portfolio.dcaBySymbol?.[sym]?.quantity ?? 0;
    const pos = (k: LeverageAssetKey) => a.leveragePositions[k] ?? { collateralQty: 0, debtUsd: 0 };
    // Phase 7: shared Aave account with 2+ collaterals → the one on-chain debt is split pro-rata by supplied USD,
    // so every box shows the same account LTV as DeFi Saver (no false per-asset alarms)
    const wbtcUsdLive = (liveAave?.collateralWbtc ?? 0) * (btcPx ?? 0);
    const wstUsdLive = liveWstEth * (px('wstETH') ?? 0);
    const multi = !!liveAave && liveAave.collateralWbtc > 0 && liveWstEth > 0 && wbtcUsdLive + wstUsdLive > 0;
    const liveDebt = liveAave ? (liveAave.totalDebtBaseUsd ?? liveAave.debtUsd) : 0;
    const share = (usd: number) => (multi ? (liveDebt * usd) / (wbtcUsdLive + wstUsdLive) : null);
    const boxes: Record<LeverageAssetKey, LeverageBox> = {
      WBTC: evaluateLeverageBox('WBTC', {
        collateralQty: multi ? liveAave!.collateralWbtc : a.systemState.defi_collateral_wbtc,
        debtUsd: share(wbtcUsdLive) ?? a.systemState.defi_debt_usdc,
        priceUsd: btcPx,
        borrowApyPct: apy,
        sBtc,
        depositQty: btcPx ? (orderUsd('BTC') * DEFI_SHARE) / btcPx : 0,
        heldQty: heldQty('BTC') + (a.systemState.cold_storage_btc ?? 0),
        totalQty: a.portfolio.custody.coldStorageBtc + a.portfolio.custody.arbWbtc,
      }),
      // Phase 7: on-chain aArbWstETH supply always counts (never 'Žiadna pozícia' when wstETH is supplied)
      wstETH: evaluateLeverageBox('wstETH', {
        ...pos('wstETH'),
        collateralQty: Math.max(pos('wstETH').collateralQty, liveWstEth),
        debtUsd: share(wstUsdLive) ?? pos('wstETH').debtUsd,
        priceUsd: px('wstETH'),
        borrowApyPct: apy,
        sBtc,
        depositQty: px('wstETH') ? orderUsd('wstETH') / px('wstETH')! : 0,
        heldQty: Math.max(heldQty('wstETH'), liveWstEth),
        totalQty: Math.max(heldQty('wstETH'), liveWstEth),
      }),
      // Kamino USDC borrow APY live from DefiLlama (last-known fallback); price = SOL (qty entered in SOL)
      JitoSOL: evaluateLeverageBox('JitoSOL', {
        ...pos('JitoSOL'),
        priceUsd: px('SOL'),
        borrowApyPct: kaminoBorrow?.borrowApyPct ?? null,
        sBtc,
        depositQty: px('SOL') ? orderUsd('SOL') / px('SOL')! : 0,
        heldQty: heldQty('SOL'),
        totalQty: heldQty('SOL'),
      }),
    };
    return boxes;
  }, [a.execution.orders, assets, a.leverage.aaveUsdcBorrowApy, a.cycle.sBtc, a.leveragePositions, a.systemState.defi_collateral_wbtc, a.systemState.defi_debt_usdc, a.systemState.cold_storage_btc, a.portfolio.dcaBySymbol, a.portfolio.custody, btcPx, kaminoBorrow, liveWstEth, liveAave]);

  // Phase 7: shared multi-collateral Aave V3 account, 1:1 with DeFi Saver (on-chain base values)
  const aaveAccount = useMemo(() => {
    if (!liveAave) return null;
    const C = liveAave.totalCollateralBaseUsd ?? liveAave.collateralUsd;
    if (!(C > 0)) return null;
    const hf = liveAave.healthFactorExact ?? liveAave.healthFactor;
    const metrics = aaveAccountMetrics({
      totalCollateralBaseUsd: C,
      totalDebtBaseUsd: liveAave.totalDebtBaseUsd ?? liveAave.debtUsd,
      liquidationThresholdPct: liveAave.liquidationThresholdPct,
      healthFactor: hf,
    });
    const view = multiCollateralView(
      [
        { symbol: 'WBTC', qty: liveAave.collateralWbtc, priceUsd: btcPx },
        { symbol: 'wstETH', qty: liveWstEth, priceUsd: assets?.wstETH?.price_usd ?? null },
      ],
      metrics.healthFactor,
    );
    return {
      metrics,
      view,
      collateralUsd: C,
      debtUsd: liveAave.totalDebtBaseUsd ?? liveAave.debtUsd,
      liquidationThresholdPct: liveAave.liquidationThresholdPct,
      readFrom: liveAave.readFrom ?? 'SMART_WALLET',
      address: liveAave.walletAddress,
      syncedAt: liveAave.syncedAt,
    };
  }, [liveAave, liveWstEth, btcPx, assets]);

  // Phase 7: Loan Shifter (DefiLlama free /lendBorrow + /pools), break-even guarded
  const loanShift = useMemo(() => {
    const wbtcQty = liveAave?.collateralWbtc ?? a.systemState.defi_collateral_wbtc ?? 0;
    const wstQty = Math.max(liveWstEth, a.leveragePositions.wstETH?.collateralQty ?? 0);
    const wstPx = assets?.wstETH?.price_usd ?? 0;
    const wbtcUsd = wbtcQty * (btcPx ?? 0);
    const wstUsd = wstQty * wstPx;
    const collateral = wbtcUsd >= wstUsd || wstUsd === 0 ? 'WBTC' : 'wstETH';
    const debtUsd = liveAave ? (liveAave.totalDebtBaseUsd ?? liveAave.debtUsd) : (a.systemState.defi_debt_usdc ?? 0);
    const plan = planLoanShift(shifter.markets, {
      protocol: 'Aave V3',
      chain: 'Arbitrum',
      collateral,
      debt: 'USDC',
      collateralUsd: collateral === 'WBTC' ? wbtcUsd : wstUsd,
      debtUsd,
      currentBorrowApyPct: a.leverage.aaveUsdcBorrowApy ?? null,
    });
    return { ...plan, lastKnown: shifter.lastKnown, at: shifter.at };
  }, [shifter, liveAave, liveWstEth, a.systemState.defi_collateral_wbtc, a.systemState.defi_debt_usdc, a.leveragePositions.wstETH, a.leverage.aaveUsdcBorrowApy, assets, btcPx]);

  const nearLiq = Object.values(leverageBoxes).filter((b) => b.nearLiquidation);
  const borrowBrake = Object.values(leverageBoxes).some((b) => !b.newBorrowAllowed);

  const today = useMemo(
    () =>
      buildTodayVerdict({
        gateOpen: gate.open,
        gateEvaluated: gate.evaluated,
        sBtc: a.cycle.sBtc,
        zoneTitleSk: a.cycle.zone.titleSk,
        weeklyBudgetUsd: a.execution.effectiveDeployUsd,
        mstrxReasonSk: a.scoring.mstrx?.reasonSk ?? null,
        smartTimingWait: !smartTiming.nyseOpen,
        nearLiquidation: nearLiq.length > 0,
        borrowBrake,
        rotationsCount: a.portfolio.rotationTriggers.filter((t) => t.severity === 'ACTION').length,
        btcOnly: a.btcOnly,
      }),
    [gate, a.cycle.sBtc, a.cycle.zone.titleSk, a.execution.effectiveDeployUsd, a.scoring.mstrx, smartTiming, nearLiq.length, borrowBrake, a.portfolio.rotationTriggers, a.btcOnly],
  );

  const snowball = useMemo(() => {
    const v = a.vault.bySymbol;
    return planSnowball({
      sBtc: a.cycle.sBtc,
      spyDrawdownPct: assets?.SPYx?.drawdown_from_ath_pct ?? null,
      brkDrawdownPct: assets?.['BRK.Bx']?.drawdown_from_ath_pct ?? null,
      susdsUsd: v.sUSDS?.valueUsd ?? 0,
      gldxUsd: v.GLDx?.valueUsd ?? 0,
      stabilityUsd: (v.SPYx?.valueUsd ?? 0) + (v['BRK.Bx']?.valueUsd ?? 0),
      debtUsd: a.systemState.defi_debt_usdc,
      vaultInflowUsd: a.vault.weeklyDrip.direction === 'DRIP_OUT' ? a.vault.weeklyDrip.amountUsd : 0,
    });
  }, [a.vault, a.cycle.sBtc, assets, a.systemState.defi_debt_usdc]);

  const batches = useMemo(() => {
    const h = a.portfolio.dcaBySymbol;
    const collW = a.leveragePositions.wstETH?.collateralQty ?? 0;
    const collS = a.leveragePositions.JitoSOL?.collateralQty ?? 0;
    const wst = h.wstETH ? Math.max(0, h.wstETH.quantity - collW) * h.wstETH.priceUsd : 0;
    const sol = h.SOL ? Math.max(0, h.SOL.quantity - collS) * h.SOL.priceUsd : 0;
    return suggestBatchTransfers(
      {
        WBTC_TO_BTC: Math.max(a.portfolio.custody.excessArbWbtcUsd, a.portfolio.custody.pendingColdStorageUsd),
        WSTETH_TO_ETH: wst,
        JITOSOL_TO_SOL: sol,
        GLDX_TO_PAXG: a.vault.bySymbol.GLDx?.valueUsd ?? 0,
        SUSDS_TO_SOLANA: a.vault.solanaBridge.pendingUsd,
      },
      assets?.SOL?.price_usd ?? null,
    );
  }, [a.portfolio, a.leveragePositions, a.vault, assets]);

  // Phase 6: dynamic buy timer (base rhythm Monday) from live 14D RSI, 7D change, S1 pivot, NYSE, S_BTC
  const buyTimer = useMemo(() => {
    const b = assets?.BTC;
    const STOCKS = new Set(['MSTRx', 'SPYx', 'BRK.Bx', 'GLDx', 'BMNR']);
    return evaluateBuyTimer({
      sBtc: a.cycle.sBtc,
      rsi14d: b?.rsi_14d ?? null,
      change7dPct: b?.change_7d_pct ?? null,
      priceUsd: btcPx,
      s1SupportUsd: b?.s1_support_usd ?? null,
      nyseOpen: smartTiming.nyseOpen,
      hasStockOrders: a.execution.orders.some((o) => STOCKS.has(o.asset.symbol) && o.totalUsd > 0),
      isMonday: isMondayInZone(new Date()),
    });
  }, [assets, btcPx, a.cycle.sBtc, smartTiming.nyseOpen, a.execution.orders]);

  // Phase 6: smooth Bull-run profit drip — unwind DeFi debt first, then 80/20 vault by its targets
  const profitDrip = useMemo(
    () =>
      planProfitDrip({
        sBtc: a.cycle.sBtc,
        alts: a.portfolio.dcaHoldings.map((h) => ({ symbol: h.asset.symbol, category: h.asset.category, quantity: h.quantity, valueUsd: h.valueUsd, avgCostUsd: h.avgCostUsd })),
        defiDebtUsd:
          (a.systemState.defi_debt_usdc ?? 0) + (a.leveragePositions.wstETH?.debtUsd ?? 0) + (a.leveragePositions.JitoSOL?.debtUsd ?? 0),
        vaultTargets: a.vault.holdings.map((v) => ({ symbol: v.symbol, targetPct: v.targetPct })),
      }),
    [a.cycle.sBtc, a.portfolio.dcaHoldings, a.systemState.defi_debt_usdc, a.leveragePositions, a.vault.holdings],
  );

  return { gate, smartTiming, kaminoBorrow, leverageBoxes, nearLiq, borrowBrake, today, snowball, batches, buyTimer, profitDrip, aaveAccount, loanShift };
}
