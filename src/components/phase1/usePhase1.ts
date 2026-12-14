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
import { useKaminoPosition, usePhase8Prefs } from '@/hooks/usePhase8Data';
import { JITOSOL_MINT, kaminoLiquidationPrice } from '@/lib/phase8/kamino';
import type { WalletSyncSnapshot } from '@/lib/walletSync';
import { buildBoxDcaView, type BoxDcaView } from '@/lib/phase85/leverageView';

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
  // Phase 8: Kamino (JitoSOL) — wallet from Settings, else the main Solana address; live via the public Kamino API
  const prefs = usePhase8Prefs();
  const solWallet = a.userWallets.find((w) => w.wallet_type === 'SOLANA')?.address ?? null;
  const kaminoWallet = prefs.kaminoWallet.trim() || solWallet;
  const kamino = useKaminoPosition(kaminoWallet);
  const jito = useMemo(() => {
    let qty = 0;
    let px: number | null = null;
    for (const w of a.userWallets) {
      const snap = w.last_sync_snapshot as WalletSyncSnapshot | undefined;
      for (const t of snap?.discoveredTokens ?? []) {
        if (t.mintOrAddress === JITOSOL_MINT) {
          qty += t.quantity;
          if (t.priceUsd > 0) px = t.priceUsd;
        }
      }
    }
    return { qty, px };
  }, [a.userWallets]);

  const gate = useMemo(
    () => evaluateMacroGate(btcPx, m?.btc_200w_sma ?? null, a.cycle.above200wSma),
    [btcPx, m?.btc_200w_sma, a.cycle.above200wSma],
  );
  const smartTiming = useMemo(() => evaluateSmartTiming(new Date()), []);

  const leverageAll = useMemo(() => {
    const levInputs: Partial<Record<LeverageAssetKey, { collateralQty: number; debtUsd: number; priceUsd: number | null; heldOutsideQty: number; weeklyBuyQty: number; unitSk: string }>> = {};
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
      WBTC: (() => {
        const inp = {
        collateralQty: multi ? liveAave!.collateralWbtc : a.systemState.defi_collateral_wbtc,
        debtUsd: share(wbtcUsdLive) ?? a.systemState.defi_debt_usdc,
        priceUsd: btcPx,
        borrowApyPct: apy,
        sBtc,
        depositQty: btcPx ? (orderUsd('BTC') * DEFI_SHARE) / btcPx : 0,
        heldQty: heldQty('BTC') + (a.systemState.cold_storage_btc ?? 0),
        totalQty: a.portfolio.custody.coldStorageBtc + a.portfolio.custody.arbWbtc,
        };
        levInputs.WBTC = { collateralQty: inp.collateralQty, debtUsd: inp.debtUsd, priceUsd: btcPx, heldOutsideQty: Math.max(0, inp.totalQty - inp.collateralQty), weeklyBuyQty: btcPx ? orderUsd('BTC') / btcPx : 0, unitSk: 'WBTC' };
        return evaluateLeverageBox('WBTC', inp);
      })(),
      // Phase 7: on-chain aArbWstETH supply always counts (never 'Žiadna pozícia' when wstETH is supplied)
      wstETH: (() => {
        const inp = {
        ...pos('wstETH'),
        collateralQty: Math.max(pos('wstETH').collateralQty, liveWstEth),
        debtUsd: share(wstUsdLive) ?? pos('wstETH').debtUsd,
        priceUsd: px('wstETH'),
        borrowApyPct: apy,
        sBtc,
        depositQty: px('wstETH') ? orderUsd('wstETH') / px('wstETH')! : 0,
        heldQty: Math.max(heldQty('wstETH'), liveWstEth),
        totalQty: Math.max(heldQty('wstETH'), liveWstEth),
        };
        const tot = Math.max(heldQty('wstETH'), liveWstEth);
        levInputs.wstETH = { collateralQty: inp.collateralQty, debtUsd: inp.debtUsd, priceUsd: px('wstETH'), heldOutsideQty: Math.max(0, tot - inp.collateralQty), weeklyBuyQty: px('wstETH') ? orderUsd('wstETH') / px('wstETH')! : 0, unitSk: 'wstETH' };
        return evaluateLeverageBox('wstETH', inp);
      })(),
      // Kamino USDC borrow APY live from DefiLlama (last-known fallback). Phase 8: priced in JitoSOL when the wallet
      // holds JitoSOL (live price), collateral / debt from the live Kamino obligation; else SOL units as before.
      JitoSOL: (() => {
        const kp = kamino.position;
        const usePx = jito.px ?? px('SOL');
        const inJito = jito.px !== null;
        const coll = kp && usePx ? kp.jitoCollateralUsd / usePx : pos('JitoSOL').collateralQty;
        const held = inJito ? jito.qty : heldQty('SOL');
        levInputs.JitoSOL = { collateralQty: coll, debtUsd: kp ? kp.debtUsd : pos('JitoSOL').debtUsd, priceUsd: usePx, heldOutsideQty: held, weeklyBuyQty: px('SOL') ? orderUsd('SOL') / px('SOL')! : 0, unitSk: inJito ? 'JitoSOL' : 'SOL' };
        return evaluateLeverageBox('JitoSOL', {
          collateralQty: coll,
          debtUsd: kp ? kp.debtUsd : pos('JitoSOL').debtUsd,
          priceUsd: usePx,
          borrowApyPct: kaminoBorrow?.borrowApyPct ?? null,
          sBtc,
          depositQty: px('SOL') && !inJito ? orderUsd('SOL') / px('SOL')! : 0,
          heldQty: held,
          totalQty: held + coll,
          unitSk: inJito ? 'JitoSOL' : undefined,
        });
      })(),
    };
    return { boxes, inputs: levInputs };
  }, [a.execution.orders, assets, a.leverage.aaveUsdcBorrowApy, a.cycle.sBtc, a.leveragePositions, a.systemState.defi_collateral_wbtc, a.systemState.defi_debt_usdc, a.systemState.cold_storage_btc, a.portfolio.dcaBySymbol, a.portfolio.custody, btcPx, kaminoBorrow, liveWstEth, liveAave, kamino.position, jito]);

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

  const levBoxInputs = leverageAll.inputs;
  const leverageBoxes = leverageAll.boxes;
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

  const kaminoLive = useMemo(() => {
    const kp = kamino.position;
    if (!kaminoWallet) return null;
    const p = jito.px ?? assets?.SOL?.price_usd ?? null;
    return { wallet: kaminoWallet, fromSettings: !!prefs.kaminoWallet.trim(), position: kp, error: kamino.error, loading: kamino.loading, liqPriceUsd: kaminoLiquidationPrice(p, kp), priceSk: jito.px ? 'JitoSOL' : 'SOL' };
  }, [kamino, kaminoWallet, prefs.kaminoWallet, jito.px, assets]);

  // Phase 8.5: weekly Collateral / Borrow DCA, automation, unified on-chain Aave metrics for the WBTC box
  const leverageDca = useMemo(() => {
    const out = {} as Record<LeverageAssetKey, BoxDcaView | null>;
    const acc = aaveAccount;
    for (const k of ['WBTC', 'wstETH', 'JitoSOL'] as LeverageAssetKey[]) {
      const inp = levBoxInputs[k];
      if (!inp) {
        out[k] = null;
        continue;
      }
      const aaveLive =
        k !== 'JitoSOL' && acc && (liveAave?.collateralWbtc ?? 0) + liveWstEth > 0
          ? { liquidationThresholdPct: acc.liquidationThresholdPct, healthFactor: acc.metrics.healthFactor, ltvPct: acc.metrics.ltvPct, liqPriceUsd: acc.view.liqPriceUsd, multi: acc.view.multi, accountDropPct: acc.view.accountDropPct }
          : null;
      const apy = k === 'JitoSOL' ? (kaminoBorrow?.borrowApyPct ?? null) : (a.leverage.aaveUsdcBorrowApy ?? null);
      out[k] = buildBoxDcaView({ key: k, box: leverageBoxes[k], sBtc: a.cycle.sBtc, borrowApyPct: apy, ...inp, aave: aaveLive, kaminoLiqLtvPct: kamino.position?.liquidationLtvPct ?? null });
    }
    return out;
  }, [levBoxInputs, leverageBoxes, aaveAccount, liveAave, liveWstEth, kaminoBorrow, a.leverage.aaveUsdcBorrowApy, a.cycle.sBtc, kamino.position]);

  return { levBoxInputs, leverageDca, kaminoLive, gate, smartTiming, kaminoBorrow, leverageBoxes, nearLiq, borrowBrake, today, snowball, batches, buyTimer, profitDrip, aaveAccount, loanShift };
}
