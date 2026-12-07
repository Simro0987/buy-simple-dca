import { useMemo } from 'react';
import type { useAdvisorState } from '@/hooks/useAdvisorState';
import { evaluateLeverageBox, type LeverageAssetKey, type LeverageBox } from '@/lib/phase1/leverage';
import { evaluateMacroGate } from '@/lib/phase1/macroGate';
import { evaluateSmartTiming } from '@/lib/phase1/smartTiming';
import { buildTodayVerdict } from '@/lib/phase1/today';
import { planSnowball } from '@/lib/phase1/snowball';
import { suggestBatchTransfers } from '@/lib/phase1/batchTransfers';
import { useLiveApy } from './useLiveApy';

export type Advisor = ReturnType<typeof useAdvisorState>;

export const DEFI_SHARE = 0.33;

/** Derives all Phase 1 view models from the advisor state (pure, memoized). */
export function usePhase1(a: Advisor) {
  const m = a.marketCache;
  const assets = m?.payload?.assets;
  const btcPx = m?.btc_price_usd ?? null;
  const { kaminoBorrow } = useLiveApy();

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
    const boxes: Record<LeverageAssetKey, LeverageBox> = {
      WBTC: evaluateLeverageBox('WBTC', {
        collateralQty: a.systemState.defi_collateral_wbtc,
        debtUsd: a.systemState.defi_debt_usdc,
        priceUsd: btcPx,
        borrowApyPct: apy,
        sBtc,
        depositQty: btcPx ? (orderUsd('BTC') * DEFI_SHARE) / btcPx : 0,
        heldQty: heldQty('BTC') + (a.systemState.cold_storage_btc ?? 0),
      }),
      wstETH: evaluateLeverageBox('wstETH', {
        ...pos('wstETH'),
        priceUsd: px('wstETH'),
        borrowApyPct: apy,
        sBtc,
        depositQty: px('wstETH') ? orderUsd('wstETH') / px('wstETH')! : 0,
        heldQty: heldQty('wstETH'),
      }),
      // Kamino USDC borrow APY live from DefiLlama (last-known fallback); price = SOL (qty entered in SOL)
      JitoSOL: evaluateLeverageBox('JitoSOL', {
        ...pos('JitoSOL'),
        priceUsd: px('SOL'),
        borrowApyPct: kaminoBorrow?.borrowApyPct ?? null,
        sBtc,
        depositQty: px('SOL') ? orderUsd('SOL') / px('SOL')! : 0,
        heldQty: heldQty('SOL'),
      }),
    };
    return boxes;
  }, [a.execution.orders, assets, a.leverage.aaveUsdcBorrowApy, a.cycle.sBtc, a.leveragePositions, a.systemState.defi_collateral_wbtc, a.systemState.defi_debt_usdc, a.systemState.cold_storage_btc, a.portfolio.dcaBySymbol, btcPx, kaminoBorrow]);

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

  return { gate, smartTiming, kaminoBorrow, leverageBoxes, nearLiq, borrowBrake, today, snowball, batches };
}
