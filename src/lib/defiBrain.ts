/**
 * BTC Advisor Phase 4.12 — 4-Layer DeFi Brain ("DeFi Mozog") strictly on Arbitrum One.
 * Pure deterministic calculator + read-only DefiLlama Compound V3 Arbitrum APY fetcher.
 */

export const DEFI_BRAIN_COLD_RESERVE_TARGET_PCT = 67;
export const DEFI_BRAIN_LTV_WARNING_PCT = 30;
export const DEFI_BRAIN_LTV_HARDCAP_PCT = 33;
export const DEFI_BRAIN_LIQ_LTV_RATIO = 0.78; // Aave V3 Arbitrum WBTC liquidation threshold
export const DEFI_BRAIN_REFINANCING_SPREAD_PCT = 1.5;

export interface UnwindStep {
  stepNumber: 1 | 2 | 3;
  titleSk: string;
  triggerPriceUsd: number | null;
  repayUsdc: number;
  detailSk: string;
}

export interface DefiBrainResult {
  currentLtvPct: number;
  ltvWarningActive: boolean; // >= 30% approaching 33% hardcap
  // Layer 1: Cold Storage Reserve (67%)
  totalCoreBtc: number;
  coldTargetBtc: number;
  coldCurrentBtc: number;
  coldReserveDeltaBtc: number; // positive = move to cold storage
  // Layer 2: Arbitrum One Collateral & Refinancing Alert
  aaveBorrowApyPct: number | null;
  compoundBorrowApyPct: number | null;
  apySpreadPct: number | null; // aave - compound
  refinancingAlertActive: boolean; // ONLY if Compound V3 is cheaper by > 1.5%
  // Layer 3: Turbo Calculator + Hard 200D SMA Boost Lock + 78% LTV Liquidation Price
  boostLockedBelow200dSma: boolean;
  boostLockBannerSk: string | null;
  maxAllowedLeverage: number;
  mergedCollateralWbtc: number;
  mergedCollateralUsd: number;
  mergedDebtUsdc: number;
  liquidationPrice78Usd: number | null;
  suggestedSupplyWbtc: number;
  suggestedBorrowUsdc: number;
  suggestedRepayUsdc: number;
  // Layer 4: Static Unwind Ladder & Live Guardian
  autoRepayChecklistSk: string[];
  unwindLadder: UnwindStep[];
  liveGuardianPhase: 'PHASE_0_STABLE' | 'PHASE_1_CAUTION' | 'PHASE_2_UNWIND';
  liveGuardianLabelSk: string;
  liveGuardianTone: 'emerald' | 'amber' | 'rose';
}

export function evaluateDefiBrain(params: {
  btcPriceUsd: number;
  btc200dSma: number | null;
  coldStorageBtc: number;
  defiCollateralWbtc: number;
  defiDebtUsdc: number;
  aaveUsdcBorrowApy: number | null;
  compoundUsdcBorrowApy: number | null;
  sBtc: number;
  fearGreedIndex: number | null;
  athPriceUsd?: number | null;
}): DefiBrainResult {
  const btcPx = Math.max(0, params.btcPriceUsd);
  const wbtc = Math.max(0, params.defiCollateralWbtc);
  const debt = Math.max(0, params.defiDebtUsdc);
  const cold = Math.max(0, params.coldStorageBtc);

  const collateralUsd = wbtc * btcPx;
  const currentLtvPct = collateralUsd > 0 ? Number(((debt / collateralUsd) * 100).toFixed(2)) : 0;
  const ltvWarningActive = currentLtvPct >= DEFI_BRAIN_LTV_WARNING_PCT;

  // Layer 1: 67% Cold Storage reserve target
  const netAaveBtc = btcPx > 0 ? Math.max(0, wbtc - debt / btcPx) : wbtc;
  const totalCoreBtc = Number((cold + netAaveBtc).toFixed(6));
  const coldTargetBtc = Number((totalCoreBtc * (DEFI_BRAIN_COLD_RESERVE_TARGET_PCT / 100)).toFixed(6));
  const coldReserveDeltaBtc = Number(Math.max(0, coldTargetBtc - cold).toFixed(6));

  // Layer 2: Arbitrum One Aave V3 vs Compound V3 USDC Borrow APY
  const aaveApy =
    typeof params.aaveUsdcBorrowApy === 'number' && Number.isFinite(params.aaveUsdcBorrowApy)
      ? Number(params.aaveUsdcBorrowApy.toFixed(2))
      : null;
  const compApy =
    typeof params.compoundUsdcBorrowApy === 'number' && Number.isFinite(params.compoundUsdcBorrowApy)
      ? Number(params.compoundUsdcBorrowApy.toFixed(2))
      : null;
  const apySpreadPct =
    aaveApy !== null && compApy !== null ? Number((aaveApy - compApy).toFixed(2)) : null;
  const refinancingAlertActive =
    apySpreadPct !== null && apySpreadPct > DEFI_BRAIN_REFINANCING_SPREAD_PCT;

  // Layer 3: Hard Boost Lock below 200D SMA + 78% LTV Liquidation Price
  const boostLockedBelow200dSma =
    btcPx > 0 &&
    typeof params.btc200dSma === 'number' &&
    params.btc200dSma > 0 &&
    btcPx < params.btc200dSma;

  const boostLockBannerSk = boostLockedBelow200dSma
    ? 'Cena BTC je pod 200D SMA — Boost zakázaný, iba čistý spotový vklad.'
    : null;

  const maxAllowedLeverage = boostLockedBelow200dSma ? 1.0 : 1.33;
  const liquidationPrice78Usd =
    wbtc > 0 && debt > 0 ? Number((debt / (wbtc * DEFI_BRAIN_LIQ_LTV_RATIO)).toFixed(2)) : null;

  const safeHeadroomUsdc =
    !boostLockedBelow200dSma && collateralUsd > 0
      ? Math.max(0, collateralUsd * (DEFI_BRAIN_LTV_HARDCAP_PCT / 100) - debt)
      : 0;
  const targetSafeDebt = collateralUsd * 0.25;
  const suggestedRepayUsdc = debt > targetSafeDebt ? Number((debt - targetSafeDebt).toFixed(2)) : debt;

  // Layer 4: Static Unwind Ladder (3 steps from macro ATH) & Live Guardian
  const macroAth =
    params.athPriceUsd && params.athPriceUsd > 0
      ? params.athPriceUsd
      : btcPx > 0
        ? btcPx * 1.35
        : null;
  const step1Usdc = Number((debt * 0.33).toFixed(2));
  const step2Usdc = Number((debt * 0.33).toFixed(2));
  const step3Usdc = Number(Math.max(0, debt - step1Usdc - step2Usdc).toFixed(2));

  const unwindLadder: UnwindStep[] = [
    {
      stepNumber: 1,
      titleSk: 'Cieľ 1: splatiť 33 % dlhu',
      triggerPriceUsd: macroAth ? Number((macroAth * 1.1).toFixed(0)) : null,
      repayUsdc: step1Usdc,
      detailSk: 'Prvý výber zisku pri prelomení makro ATH (+10 %).',
    },
    {
      stepNumber: 2,
      titleSk: 'Cieľ 2: ďalších 33 % dlhu',
      triggerPriceUsd: macroAth ? Number((macroAth * 1.3).toFixed(0)) : null,
      repayUsdc: step2Usdc,
      detailSk: 'Druhá vlna oddlženia v zóne eufórie (+30 % nad ATH).',
    },
    {
      stepNumber: 3,
      titleSk: 'Cieľ 3: splatiť 100 % dlhu a vybrať čistý WBTC do Cold Storage',
      triggerPriceUsd: macroAth ? Number((macroAth * 1.55).toFixed(0)) : null,
      repayUsdc: step3Usdc,
      detailSk: 'Úplné uzavretie páky a presun čistého BTC do hardware peňaženky.',
    },
  ];

  const fg = params.fearGreedIndex ?? 50;
  let liveGuardianPhase: DefiBrainResult['liveGuardianPhase'] = 'PHASE_0_STABLE';
  let liveGuardianLabelSk = 'Fáza 0 — Stabilný';
  let liveGuardianTone: DefiBrainResult['liveGuardianTone'] = 'emerald';

  if (params.sBtc >= 72 || fg >= 78 || currentLtvPct >= 33) {
    liveGuardianPhase = 'PHASE_2_UNWIND';
    liveGuardianLabelSk = 'Fáza 2 — Unwind';
    liveGuardianTone = 'rose';
  } else if (params.sBtc >= 58 || fg >= 65 || currentLtvPct >= 30 || boostLockedBelow200dSma) {
    liveGuardianPhase = 'PHASE_1_CAUTION';
    liveGuardianLabelSk = 'Fáza 1 — Opatrnosť';
    liveGuardianTone = 'amber';
  }

  return {
    currentLtvPct,
    ltvWarningActive,
    totalCoreBtc,
    coldTargetBtc,
    coldCurrentBtc: cold,
    coldReserveDeltaBtc,
    aaveBorrowApyPct: aaveApy,
    compoundBorrowApyPct: compApy,
    apySpreadPct,
    refinancingAlertActive,
    boostLockedBelow200dSma,
    boostLockBannerSk,
    maxAllowedLeverage,
    mergedCollateralWbtc: wbtc,
    mergedCollateralUsd: Number(collateralUsd.toFixed(2)),
    mergedDebtUsdc: debt,
    liquidationPrice78Usd,
    suggestedSupplyWbtc: Number((wbtc > 0 ? wbtc : coldReserveDeltaBtc).toFixed(6)),
    suggestedBorrowUsdc: Number(safeHeadroomUsdc.toFixed(2)),
    suggestedRepayUsdc: Number(suggestedRepayUsdc.toFixed(2)),
    autoRepayChecklistSk: [
      'DeFi Saver Auto-Repay: spúšťač 175 % Ratio (HF ~1,20) → cieľ 210 % (HF ~1,50)',
      'Over aktívny Arbitrum One Aave V3 Smart Wallet (žiadny manuálny podpis v noci)',
      'Udržuj tvrdý strop LTV ≤ 33 % (bez nového borrow pod 200D SMA)',
    ],
    unwindLadder,
    liveGuardianPhase,
    liveGuardianLabelSk,
    liveGuardianTone,
  };
}

/**
 * Fetches live Compound V3 Arbitrum One USDC borrow APY via public DefiLlama yields API (5s timeout).
 * Returns null gracefully on network failure (zero mock data).
 */
export async function fetchCompoundV3ArbitrumBorrowApy(): Promise<number | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch('https://yields.llama.fi/poolsBorrow', {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: Array<{
        project?: string;
        chain?: string;
        symbol?: string;
        apyBaseBorrow?: number | null;
        apyRewardBorrow?: number | null;
      }>;
    };
    const pool = (json.data ?? []).find(
      (p) =>
        (p.project ?? '').toLowerCase() === 'compound-v3' &&
        (p.chain ?? '').toLowerCase() === 'arbitrum' &&
        (p.symbol ?? '').toUpperCase().includes('USDC') &&
        typeof p.apyBaseBorrow === 'number' &&
        Number.isFinite(p.apyBaseBorrow),
    );
    if (!pool || typeof pool.apyBaseBorrow !== 'number') return null;
    const netBorrow = Math.max(0, pool.apyBaseBorrow - (pool.apyRewardBorrow ?? 0));
    return Number(netBorrow.toFixed(2));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
