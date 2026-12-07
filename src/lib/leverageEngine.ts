/**
 * Leverage / risk math for the 5-layer Stake architecture (advisory only).
 * All numbers derive from LIVE prices — no hardcoded market values.
 */

export interface AssetLeverageConfig {
  symbol: 'BTC' | 'ETH';
  collateralSymbol: string;      // cbBTC / wstETH
  reservePct: number;            // Layer 1 cold storage share
  workingPct: number;            // Layer 2 collateral share
  nativeStakePct: number;        // ETH only (0 for BTC)
  targetLtv: number;
  maxLtv: number;                // hard cap
  liqThreshold: number;          // protocol liquidation threshold
  dcaWeeks: number;
}

export const BTC_CONFIG: AssetLeverageConfig = {
  symbol: 'BTC',
  collateralSymbol: 'cbBTC',
  reservePct: 67,
  workingPct: 33,
  nativeStakePct: 0,
  targetLtv: 0.25,
  maxLtv: 0.33,
  liqThreshold: 0.78,
  dcaWeeks: 4,
};

export const ETH_CONFIG: AssetLeverageConfig = {
  symbol: 'ETH',
  collateralSymbol: 'wstETH',
  reservePct: 20,
  workingPct: 25,
  nativeStakePct: 55,
  targetLtv: 0.18,
  maxLtv: 0.25,
  liqThreshold: 0.80,
  dcaWeeks: 4,
};

/** Never plan additional borrowing beyond the asset-specific hardcap. */
export function borrowPlan(collateral: number, price: number | undefined, existingDebt: number, cfg: AssetLeverageConfig) {
  if (!price || !Number.isFinite(price) || price <= 0 || !Number.isFinite(collateral) || collateral <= 0) {
    return { targetDebt: null, additionalDebt: 0, hardcapDebt: null };
  }
  const current = Number.isFinite(existingDebt) ? Math.max(0, existingDebt) : 0;
  const hardcapDebt = collateral * price * cfg.maxLtv;
  const targetDebt = collateral * price * Math.min(cfg.targetLtv, cfg.maxLtv);
  return { targetDebt: Math.max(current, targetDebt), additionalDebt: Math.max(0, targetDebt - current), hardcapDebt };
}

export const STAKE_LAYER_COUNTS = { BTC: 5, ETH: 5, SOL: 2 } as const;

/** Weekly-deposit-only ALM event; falling LTV alone must never create a boost. */
export function weeklyDepositBoost(deposit: number, price: number | undefined, cfg: AssetLeverageConfig, enabled: boolean) {
  return enabled && Number.isFinite(deposit) && deposit > 0 && price && Number.isFinite(price) && price > 0
    ? deposit * price * Math.min(cfg.targetLtv, cfg.maxLtv) : 0;
}

/** Liquidation price of the collateral asset for a given debt + collateral size. */
export function liquidationPrice(
  collateralAmount: number,
  debtUsd: number,
  liqThreshold: number,
): number | null {
  if (!(collateralAmount > 0) || !(debtUsd > 0) || !(liqThreshold > 0)) return null;
  return debtUsd / (collateralAmount * liqThreshold);
}

/** Percentage drop from the live price to the liquidation price. */
export function distanceToLiquidation(livePrice?: number, liqPrice?: number | null): number | null {
  if (!livePrice || !liqPrice || livePrice <= 0) return null;
  return ((livePrice - liqPrice) / livePrice) * 100;
}

/**
 * ETH-only dynamic split: when DeFi supply yields are poor versus native
 * staking, capital reflows from Layer 2 collateral into native staking.
 */
export function dynamicNativeSplit(
  cfg: AssetLeverageConfig,
  defiApy: number | null | undefined,
  nativeApy: number,
): { nativePct: number; defiPct: number; favorNative: boolean } {
  const base = { nativePct: cfg.nativeStakePct, defiPct: cfg.workingPct, favorNative: false };
  if (cfg.symbol !== 'ETH') return base;
  if (defiApy == null) return base;
  const edge = defiApy - nativeApy;              // positive = DeFi wins
  if (edge >= 0.5) return base;
  // Shift up to the whole DeFi sleeve back into native staking.
  const shift = Math.min(cfg.workingPct, Math.round(Math.min(1, (0.5 - edge) / 2) * cfg.workingPct));
  return {
    nativePct: cfg.nativeStakePct + shift,
    defiPct: cfg.workingPct - shift,
    favorNative: shift > 0,
  };
}

export interface BorrowAllocation {
  stablePct: number;   // Morpho / Aave USDC vaults
  nativePct: number;   // swapped to cbBTC / wstETH, collateral disabled
  cashPct: number;     // liquid USDC in smart wallet
  regime: 'RISK-ON' | 'NEUTRAL' | 'DEFENSIVE';
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * AI borrow allocator — distributes borrowed USDC across 3 isolated pillars
 * from market volatility (0-100) and the fear & greed index (0-100).
 * Fear + calm markets buy native tokens; greed + volatility hoard cash.
 */
export function allocateBorrow(marketVolatility: number, fearAndGreedIndex: number): BorrowAllocation {
  const vol = clamp(Number.isFinite(marketVolatility) ? marketVolatility : 100, 0, 100);
  const fg = clamp(Number.isFinite(fearAndGreedIndex) ? fearAndGreedIndex : 100, 0, 100);

  const nativeRaw = clamp(60 - vol * 0.45 - (fg - 50) * 0.35, 5, 60);
  const cashRaw = clamp(10 + vol * 0.4 + Math.max(0, fg - 60) * 0.25, 10, 50);
  const nativePct = Math.round(nativeRaw);
  const cashPct = Math.round(cashRaw);
  const stablePct = clamp(100 - nativePct - cashPct, 0, 100);

  const regime: BorrowAllocation['regime'] =
    nativePct >= 40 ? 'RISK-ON' : cashPct >= 35 ? 'DEFENSIVE' : 'NEUTRAL';

  return { stablePct, nativePct, cashPct: 100 - nativePct - stablePct, regime };
}

export function borrowPillars(borrowUsd: number, marketVolatility: number, fearAndGreedIndex: number) {
  const allocation = allocateBorrow(marketVolatility, fearAndGreedIndex);
  const total = Number.isFinite(borrowUsd) ? Math.max(0, borrowUsd) : 0;
  const stableUsd = total * allocation.stablePct / 100;
  const nativeUsd = total * allocation.nativePct / 100;
  return { ...allocation, stableUsd, nativeUsd, cashUsd: total - stableUsd - nativeUsd, nativeCollateralEnabled: false as const };
}

/** Current LTV from live price, collateral size and debt. */
export function currentLtv(
  collateralAmount: number,
  price: number | undefined,
  debtUsd: number | null,
): number | null {
  if (!price || !(collateralAmount > 0) || debtUsd == null) return null;
  return debtUsd / (collateralAmount * price);
}

/** USDC amount to repay so the position drops back to the target LTV. */
export function repayToTarget(
  collateralAmount: number,
  price: number | undefined,
  debtUsd: number | null,
  targetLtv: number,
): number | null {
  if (!price || !(collateralAmount > 0) || !debtUsd) return null;
  const safeDebt = collateralAmount * price * targetLtv;
  return Math.max(0, debtUsd - safeDebt);
}

export type RiskLevel = 'SAFE' | 'WATCH' | 'DANGER';

/**
 * Risk classification versus the hard cap / liquidation threshold — drives the
 * "switch to de-risking" recommendation in the UI.
 */
export function riskLevel(
  ltv: number | null,
  maxLtv: number,
  liqThreshold: number,
): RiskLevel {
  if (ltv == null) return 'SAFE';
  if (ltv >= maxLtv || ltv >= liqThreshold * 0.8) return 'DANGER';
  if (ltv >= maxLtv * 0.85) return 'WATCH';
  return 'SAFE';
}

/** Repay only recovered funds; withdrawing collateral must preserve the safe LTV. */
export function unwindPlan(collateral: number, price: number | undefined, debt: number, recoveredUsdc: number, cfg: AssetLeverageConfig) {
  const safeLtv = Math.max(0.05, cfg.targetLtv - 0.1);
  const available = Number.isFinite(recoveredUsdc) ? Math.max(0, recoveredUsdc) : 0;
  if (!price || !Number.isFinite(price) || price <= 0 || !Number.isFinite(debt) || debt < 0 || !Number.isFinite(collateral) || collateral < 0) {
    return { safeLtv, required: null, repay: 0, shortfall: null, remainingDebt: debt, withdrawable: 0, postRepayLtv: null };
  }
  const required = Math.max(0, debt - collateral * price * safeLtv);
  const repay = Math.min(required, available, debt);
  const remainingDebt = Math.max(0, debt - repay);
  const withdrawable = Math.max(0, collateral - remainingDebt / (price * safeLtv));
  return { safeLtv, required, repay, shortfall: Math.max(0, required - available), remainingDebt, withdrawable,
    postRepayLtv: collateral > 0 ? remainingDebt / (collateral * price) : remainingDebt > 0 ? null : 0 };
}

export interface SupplyPosition { stableUsdc: number; nativeQty: number; cashUsdc: number }

/** Use current price, not initial borrowed fiat, when dissolving native supply. */
export function dissolvedValue(position: SupplyPosition, price: number | undefined): number | null {
  if (position.nativeQty > 0 && (!price || !Number.isFinite(price) || price <= 0)) return null;
  return position.stableUsdc + position.cashUsdc + position.nativeQty * (price ?? 0);
}

// ============================================================================
// BTC ACCUMULATION & CYCLE ADVISOR — DEFI SAVER & LEVERAGE ENGINE (PHASE 4.5)
// Pure zero-dependency deterministic helpers for Arbitrum Aave V3 WBTC / USDC.
// ============================================================================

export const AAVE_HIGH_APY_THRESHOLD = 10.0;
export const AAVE_V3_ARBITRUM_WBTC_LT = 0.78;
export const DEFI_SAVER_LIQUIDATION_RATIO_PCT = Number(((1 / AAVE_V3_ARBITRUM_WBTC_LT) * 100).toFixed(1)); // 128.2%
export const DEFI_SAVER_REPAY_TRIGGER_RATIO_PCT = 175; // LTV 57.1%, HF 1.36
export const DEFI_SAVER_REPAY_TARGET_RATIO_PCT = 210;  // LTV 47.6%, HF 1.64
export const DEFI_SAVER_BOOST_TRIGGER_RATIO_PCT = 400; // LTV 25.0%
export const DEFI_SAVER_BOOST_TARGET_RATIO_PCT = 350;  // LTV 28.57% / 1.40x
export const TARGET_LEVERAGE_1_4X = 1.4;
export const LEVERAGE_DEADBAND = 0.05;
export const REBALANCE_MIN_ACTION_USDC = 25;

export interface CoreBtcEquityInput {
  coldStorageBtc: number;
  defiCollateralWbtc: number;
  defiDebtUsdc: number;
  btcPriceUsd: number;
}

export interface CoreBtcEquityResult {
  coldStorageBtc: number;
  defiCollateralWbtc: number;
  defiDebtUsdc: number;
  debtInBtc: number;
  netAaveBtc: number;
  netCoreBtc: number;
  grossCoreBtc: number;
  coldSharePct: number;
  aaveSharePct: number;
  netCoreUsd: number;
  netAaveUsd: number;
  grossCollateralUsd: number;
}

/**
 * Computes true Core BTC Net Equity after subtracting Arbitrum Aave V3 USDC debt.
 * Borrowed collateral must never inflate Core BTC share or 100% BTC Benchmark Alpha.
 */
export function computeCoreBtcEquity(input: CoreBtcEquityInput): CoreBtcEquityResult {
  const coldStorageBtc = Math.max(0, Number.isFinite(input.coldStorageBtc) ? input.coldStorageBtc : 0);
  const defiCollateralWbtc = Math.max(0, Number.isFinite(input.defiCollateralWbtc) ? input.defiCollateralWbtc : 0);
  const defiDebtUsdc = Math.max(0, Number.isFinite(input.defiDebtUsdc) ? input.defiDebtUsdc : 0);
  const btcPriceUsd = Number.isFinite(input.btcPriceUsd) && input.btcPriceUsd > 0 ? input.btcPriceUsd : 0;

  const debtInBtc = btcPriceUsd > 0 ? defiDebtUsdc / btcPriceUsd : 0;
  const netAaveBtc = Math.max(0, defiCollateralWbtc - debtInBtc);
  const netCoreBtc = coldStorageBtc + netAaveBtc;
  const grossCoreBtc = coldStorageBtc + defiCollateralWbtc;
  const coldSharePct = netCoreBtc > 0 ? (coldStorageBtc / netCoreBtc) * 100 : 0;
  const aaveSharePct = netCoreBtc > 0 ? (netAaveBtc / netCoreBtc) * 100 : 0;

  const grossCollateralUsd = defiCollateralWbtc * btcPriceUsd;
  const netAaveUsd = netAaveBtc * btcPriceUsd;
  const netCoreUsd = netCoreBtc * btcPriceUsd;

  return {
    coldStorageBtc: Number(coldStorageBtc.toFixed(8)),
    defiCollateralWbtc: Number(defiCollateralWbtc.toFixed(8)),
    defiDebtUsdc: Number(defiDebtUsdc.toFixed(2)),
    debtInBtc: Number(debtInBtc.toFixed(8)),
    netAaveBtc: Number(netAaveBtc.toFixed(8)),
    netCoreBtc: Number(netCoreBtc.toFixed(8)),
    grossCoreBtc: Number(grossCoreBtc.toFixed(8)),
    coldSharePct: Number(coldSharePct.toFixed(1)),
    aaveSharePct: Number(aaveSharePct.toFixed(1)),
    netCoreUsd: Number(netCoreUsd.toFixed(2)),
    netAaveUsd: Number(netAaveUsd.toFixed(2)),
    grossCollateralUsd: Number(grossCollateralUsd.toFixed(2)),
  };
}

export type LeverageRebalanceAction = 'REPAY_FULL' | 'REPAY_PARTIAL' | 'BOOST' | 'HOLD';

export interface DefiSaverLeverageInput {
  coldStorageBtc: number;
  defiCollateralWbtc: number;
  defiDebtUsdc: number;
  btcPriceUsd: number;
  anchorPriceUsd: number;
  sBtc: number;
  zoneId?: string;
  aaveUsdcBorrowApy: number | null;
}

export interface DefiSaverLeverageResult {
  equity: CoreBtcEquityResult;
  aaveUsdcBorrowApy: number | null;
  highBorrowApyWarning: boolean;
  borrowApyBadgeSk: string;
  targetLeverage: 1.0 | 1.4;
  targetLtvPct: number;
  targetRatioPct: number | null;
  targetReasonSk: string;
  currentLtvPct: number;
  currentRatioPct: number | null;
  currentLeverage: number;
  currentHealthFactor: number | null;
  liquidationPriceUsd: number | null;
  liquidationRatioPct: number;
  autoRepay: {
    enabled: boolean;
    triggerRatioPct: number;
    triggerLtvPct: number;
    triggerHf: number;
    targetRatioPct: number;
    targetLtvPct: number;
    targetHf: number;
    stressPriceUsd: number;
    stressRatioPct: number | null;
    stressLtvPct: number;
    stressBreaches55Pct: boolean;
    safeRepayForStressUsd: number;
  };
  autoBoost: {
    enabled: boolean;
    triggerRatioPct: number | null;
    triggerLtvPct: number | null;
    targetRatioPct: number | null;
    targetLtvPct: number | null;
    statusLabelSk: string;
  };
  rebalance: {
    action: LeverageRebalanceAction;
    actionUsdc: number;
    estimatedWbtcDelta: number;
    headlineSk: string;
    detailSk: string;
  };
}

/**
 * Computes Carry-Cost Guard, exact copy-paste DeFi Saver Auto-Repay / Auto-Boost thresholds,
 * and Today's Rebalance action with +-0.05x deadband.
 */
export function evaluateDefiSaverLeverage(input: DefiSaverLeverageInput): DefiSaverLeverageResult {
  const equity = computeCoreBtcEquity({
    coldStorageBtc: input.coldStorageBtc,
    defiCollateralWbtc: input.defiCollateralWbtc,
    defiDebtUsdc: input.defiDebtUsdc,
    btcPriceUsd: input.btcPriceUsd,
  });

  const btcPrice = Number.isFinite(input.btcPriceUsd) && input.btcPriceUsd > 0 ? input.btcPriceUsd : 0;
  const anchorPrice = Number.isFinite(input.anchorPriceUsd) && input.anchorPriceUsd > 0 ? input.anchorPriceUsd : 0;
  const apy =
    input.aaveUsdcBorrowApy !== null && Number.isFinite(input.aaveUsdcBorrowApy)
      ? Number(input.aaveUsdcBorrowApy.toFixed(2))
      : null;

  const highBorrowApyWarning = apy !== null && apy > AAVE_HIGH_APY_THRESHOLD;
  const borrowApyBadgeSk =
    apy === null
      ? 'Aave APY: N/A'
      : highBorrowApyWarning
        ? `VYSOKÝ ÚROK AAVE (${apy.toFixed(2).replace('.', ',')} %)`
        : `Aave APY: ${apy.toFixed(2).replace('.', ',')} %`;

  const isEarlyBearSpotZone =
    input.zoneId === 'EARLY_BEAR' || (input.sBtc >= 25 && input.sBtc < 40);

  let targetLeverage: 1.0 | 1.4 = 1.4;
  let targetReasonSk = 'Cieľ 1,40× (LTV 28,57 % / Ratio 350 %) — prijateľný úrok a cyklické pásmo.';

  if (highBorrowApyWarning) {
    targetLeverage = 1.0;
    targetReasonSk = `Carry-Cost Guard: Aave USDC Borrow APY (${apy?.toFixed(2)} %) > 10 % → stiahnuť páku na 1,0×.`;
  } else if (input.sBtc >= 65) {
    targetLeverage = 1.0;
    targetReasonSk = `S_BTC ${input.sBtc.toFixed(1)} ≥ 65 → preventívne stiahnuť páku na 1,0×.`;
  } else if (isEarlyBearSpotZone) {
    targetLeverage = 1.0;
    targetReasonSk = 'Skorý Bear (S_BTC 25–40) → ochranný spot režim 1,0× bez páky.';
  }

  const targetLtvPct = targetLeverage === 1.4 ? 28.57 : 0;
  const targetRatioPct = targetLeverage === 1.4 ? DEFI_SAVER_BOOST_TARGET_RATIO_PCT : null;

  const collateralUsd = equity.grossCollateralUsd;
  const debtUsdc = equity.defiDebtUsdc;
  const netAaveUsd = equity.netAaveUsd;

  const currentLtvPct = collateralUsd > 0 ? (debtUsdc / collateralUsd) * 100 : 0;
  const currentRatioPct = debtUsdc > 0 && collateralUsd > 0 ? (collateralUsd / debtUsdc) * 100 : null;
  const currentLeverage =
    collateralUsd > 0
      ? netAaveUsd > 0
        ? collateralUsd / netAaveUsd
        : collateralUsd / Math.max(1, collateralUsd - debtUsdc)
      : 1.0;
  const currentHealthFactor =
    debtUsdc > 0 && collateralUsd > 0 ? (collateralUsd * AAVE_V3_ARBITRUM_WBTC_LT) / debtUsdc : null;
  const liquidationPriceUsd =
    debtUsdc > 0 && equity.defiCollateralWbtc > 0
      ? debtUsdc / (equity.defiCollateralWbtc * AAVE_V3_ARBITRUM_WBTC_LT)
      : null;

  // Auto-Repay parameters + stress check at -30% below anchorPrice
  const stressPriceUsd = anchorPrice > 0 ? anchorPrice * 0.7 : 0;
  const stressCollateralUsd = equity.defiCollateralWbtc * stressPriceUsd;
  const stressRatioPct =
    debtUsdc > 0 && stressCollateralUsd > 0 ? (stressCollateralUsd / debtUsdc) * 100 : null;
  const stressLtvPct =
    stressCollateralUsd > 0 && debtUsdc > 0 ? (debtUsdc / stressCollateralUsd) * 100 : 0;
  const stressBreaches55Pct = debtUsdc > 0 && stressPriceUsd > 0 && stressLtvPct > 55;
  const safeRepayForStressUsd =
    stressBreaches55Pct
      ? Math.max(0, debtUsdc - equity.defiCollateralWbtc * stressPriceUsd * 0.55)
      : 0;

  // Auto-Boost parameters
  const boostEnabled = targetLeverage === 1.4 && !highBorrowApyWarning;
  const autoBoost = boostEnabled
    ? {
        enabled: true,
        triggerRatioPct: DEFI_SAVER_BOOST_TRIGGER_RATIO_PCT,
        triggerLtvPct: 25.0,
        targetRatioPct: DEFI_SAVER_BOOST_TARGET_RATIO_PCT,
        targetLtvPct: 28.6,
        statusLabelSk: 'Spustiť nad Ratio 400 % (LTV 25,0 %) → Cieľ Ratio 350 % (LTV 28,6 % / 1,4×)',
      }
    : {
        enabled: false,
        triggerRatioPct: null,
        triggerLtvPct: null,
        targetRatioPct: null,
        targetLtvPct: null,
        statusLabelSk: 'AUTO-BOOST VYPNÚŤ (režim 1,0× alebo APY > 10 %)',
      };

  // Today's exact rebalance calculation with +-0.05x deadband
  let action: LeverageRebalanceAction = 'HOLD';
  let actionUsdc = 0;
  let estimatedWbtcDelta = 0;
  let headlineSk = 'DRŽAŤ — bez zásahu do páky';
  let detailSk = 'Žiadny aktívny kolaterál ARB WBTC alebo páka v cieľovom pásme.';

  if (targetLeverage === 1.0) {
    if (debtUsdc > 10) {
      action = 'REPAY_FULL';
      actionUsdc = debtUsdc;
      estimatedWbtcDelta = btcPrice > 0 ? actionUsdc / btcPrice : 0;
      headlineSk = `STIAHNUŤ NA 1,0× — splatiť celý dlh $${Math.round(actionUsdc).toLocaleString('sk-SK')} USDC`;
      detailSk = `Splatiť celý dlh $${actionUsdc.toFixed(2)} USDC a stiahnuť páku na 1,0×.`;
    } else {
      action = 'HOLD';
      headlineSk = 'DRŽAŤ — čistý spot režim 1,0×';
      detailSk = 'Dlh na Arbitrum Aave V3 je nulový (alebo zanedbateľný pod $10).';
    }
  } else if (netAaveUsd > 0) {
    const idealDebtUsd = netAaveUsd * 0.4; // Collateral = 1.4 * Equity => Debt = 0.4 * Equity
    if (currentLeverage < TARGET_LEVERAGE_1_4X - LEVERAGE_DEADBAND && idealDebtUsd - debtUsdc >= REBALANCE_MIN_ACTION_USDC) {
      action = 'BOOST';
      actionUsdc = idealDebtUsd - debtUsdc;
      estimatedWbtcDelta = btcPrice > 0 ? actionUsdc / btcPrice : 0;
      headlineSk = `BOOST +$${Math.round(actionUsdc).toLocaleString('sk-SK')} USDC`;
      detailSk = `Navýšiť dlh o $${actionUsdc.toFixed(2)} USDC (cca +${estimatedWbtcDelta.toFixed(6)} WBTC kolaterálu) pre návrat z ${currentLeverage.toFixed(2)}× na cieľ 1,40×.`;
    } else if (
      currentLeverage > TARGET_LEVERAGE_1_4X + LEVERAGE_DEADBAND &&
      debtUsdc - idealDebtUsd >= REBALANCE_MIN_ACTION_USDC
    ) {
      action = 'REPAY_PARTIAL';
      actionUsdc = debtUsdc - idealDebtUsd;
      estimatedWbtcDelta = btcPrice > 0 ? actionUsdc / btcPrice : 0;
      headlineSk = `SPLÁCAŤ -$${Math.round(actionUsdc).toLocaleString('sk-SK')} USDC`;
      detailSk = `Znížiť dlh o $${actionUsdc.toFixed(2)} USDC (cca -${estimatedWbtcDelta.toFixed(6)} WBTC z kolaterálu alebo hotovosť) pre návrat z ${currentLeverage.toFixed(2)}× na 1,40×.`;
    } else {
      action = 'HOLD';
      headlineSk = 'DRŽAŤ — v cieľovom pásme';
      detailSk = `Páka ${currentLeverage.toFixed(2)}× je v cieľovom pásme 1,35× – 1,45× (alebo delta < $${REBALANCE_MIN_ACTION_USDC}).`;
    }
  }

  return {
    equity,
    aaveUsdcBorrowApy: apy,
    highBorrowApyWarning,
    borrowApyBadgeSk,
    targetLeverage,
    targetLtvPct,
    targetRatioPct,
    targetReasonSk,
    currentLtvPct: Number(currentLtvPct.toFixed(1)),
    currentRatioPct: currentRatioPct !== null ? Number(currentRatioPct.toFixed(1)) : null,
    currentLeverage: Number(currentLeverage.toFixed(2)),
    currentHealthFactor: currentHealthFactor !== null ? Number(currentHealthFactor.toFixed(2)) : null,
    liquidationPriceUsd: liquidationPriceUsd !== null ? Number(liquidationPriceUsd.toFixed(0)) : null,
    liquidationRatioPct: DEFI_SAVER_LIQUIDATION_RATIO_PCT,
    autoRepay: {
      enabled: debtUsdc > 0,
      triggerRatioPct: DEFI_SAVER_REPAY_TRIGGER_RATIO_PCT,
      triggerLtvPct: 57.1,
      triggerHf: 1.36,
      targetRatioPct: DEFI_SAVER_REPAY_TARGET_RATIO_PCT,
      targetLtvPct: 47.6,
      targetHf: 1.64,
      stressPriceUsd: Number(stressPriceUsd.toFixed(0)),
      stressRatioPct: stressRatioPct !== null ? Number(stressRatioPct.toFixed(1)) : null,
      stressLtvPct: Number(stressLtvPct.toFixed(1)),
      stressBreaches55Pct,
      safeRepayForStressUsd: Number(safeRepayForStressUsd.toFixed(2)),
    },
    autoBoost,
    rebalance: {
      action,
      actionUsdc: Number(actionUsdc.toFixed(2)),
      estimatedWbtcDelta: Number(estimatedWbtcDelta.toFixed(8)),
      headlineSk,
      detailSk,
    },
  };
}

export interface BtcBuySplitInput {
  buyUsd: number;
  coldStorageBtc: number;
  netAaveBtc: number;
  btcPriceUsd: number;
}

export interface BtcBuySplitResult {
  buyUsd: number;
  coldUsd: number;
  aaveWbtcUsd: number;
  coldPctOfBuy: number;
  aavePctOfBuy: number;
  projectedColdSharePct: number;
  projectedAaveSharePct: number;
}

/**
 * Smart 67 / 33 BTC Purchase Splitter:
 * Directs a new BTC purchase toward whichever sleeve (Cold Storage 67% vs ARB Aave 33%) is underweight.
 * Defaults cleanly to 67% / 33% when Core BTC holdings are empty.
 */
export function computeBtcBuySplit(input: BtcBuySplitInput): BtcBuySplitResult {
  const buyUsd = Math.max(0, Number.isFinite(input.buyUsd) ? input.buyUsd : 0);
  const coldBtc = Math.max(0, Number.isFinite(input.coldStorageBtc) ? input.coldStorageBtc : 0);
  const aaveBtc = Math.max(0, Number.isFinite(input.netAaveBtc) ? input.netAaveBtc : 0);
  const btcPrice = Number.isFinite(input.btcPriceUsd) && input.btcPriceUsd > 0 ? input.btcPriceUsd : 0;

  if (buyUsd <= 0) {
    return {
      buyUsd: 0,
      coldUsd: 0,
      aaveWbtcUsd: 0,
      coldPctOfBuy: 67,
      aavePctOfBuy: 33,
      projectedColdSharePct: coldBtc + aaveBtc > 0 ? Number(((coldBtc / (coldBtc + aaveBtc)) * 100).toFixed(1)) : 67,
      projectedAaveSharePct: coldBtc + aaveBtc > 0 ? Number(((aaveBtc / (coldBtc + aaveBtc)) * 100).toFixed(1)) : 33,
    };
  }

  const currentColdUsd = coldBtc * btcPrice;
  const currentAaveUsd = aaveBtc * btcPrice;
  const currentTotalUsd = currentColdUsd + currentAaveUsd;

  let coldUsd: number;
  let aaveWbtcUsd: number;

  if (currentTotalUsd <= 0 || btcPrice <= 0) {
    coldUsd = Number((buyUsd * 0.67).toFixed(2));
    aaveWbtcUsd = Number((buyUsd - coldUsd).toFixed(2));
  } else {
    const newTotalUsd = currentTotalUsd + buyUsd;
    const idealColdUsd = newTotalUsd * 0.67;
    const neededColdUsd = clamp(idealColdUsd - currentColdUsd, 0, buyUsd);
    coldUsd = Number(neededColdUsd.toFixed(2));
    aaveWbtcUsd = Number(Math.max(0, buyUsd - coldUsd).toFixed(2));
  }

  const newTotalAfter = currentTotalUsd + buyUsd;
  const projectedColdSharePct =
    newTotalAfter > 0 ? Number((((currentColdUsd + coldUsd) / newTotalAfter) * 100).toFixed(1)) : 67;
  const projectedAaveSharePct = Number(Math.max(0, 100 - projectedColdSharePct).toFixed(1));

  return {
    buyUsd: Number(buyUsd.toFixed(2)),
    coldUsd,
    aaveWbtcUsd,
    coldPctOfBuy: Number(((coldUsd / buyUsd) * 100).toFixed(1)),
    aavePctOfBuy: Number(((aaveWbtcUsd / buyUsd) * 100).toFixed(1)),
    projectedColdSharePct,
    projectedAaveSharePct,
  };
}

