// Phase 7 — Aave V3 (Arbitrum) shared multi-collateral account, 1:1 with DeFi Saver (pure, no I/O).
// Inputs are raw on-chain values: getUserAccountData(address) on the Aave V3 Pool and aToken balanceOf.

export interface AaveAccountRaw {
  /** totalCollateralBase in USD (Aave base currency, 8 decimals already applied) */
  totalCollateralBaseUsd: number;
  totalDebtBaseUsd: number;
  /** currentLiquidationThreshold in % (bps / 100) */
  liquidationThresholdPct: number;
  /** healthFactor / 1e18 (null when no debt — Aave returns uint256 max) */
  healthFactor: number | null;
}

export interface AaveAccountMetrics {
  ltvPct: number | null;
  ratioPct: number | null;
  leverage: number | null;
  healthFactor: number | null;
  /** (1 − 1/HF) × 100 — how far the whole account (collateral value) may fall before liquidation */
  distanceToLiquidationPct: number | null;
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** DeFi Saver formulas: LTV = D/C, Ratio = C/D, Páka = C/(C−D), HF = hf/1e18, distance = (1 − 1/HF). */
export function aaveAccountMetrics(a: AaveAccountRaw): AaveAccountMetrics {
  const C = fin(a.totalCollateralBaseUsd) ? a.totalCollateralBaseUsd : 0;
  const D = fin(a.totalDebtBaseUsd) ? a.totalDebtBaseUsd : 0;
  const hf = fin(a.healthFactor) && a.healthFactor > 0 ? a.healthFactor : null;
  return {
    ltvPct: C > 0 ? (D / C) * 100 : null,
    ratioPct: D > 0 ? (C / D) * 100 : null,
    leverage: C > 0 && C - D > 0 ? C / (C - D) : null,
    healthFactor: D > 0 ? hf : null,
    distanceToLiquidationPct: D > 0 && hf !== null ? (1 - 1 / hf) * 100 : null,
  };
}

/** healthFactor (uint256, 1e18) → number; ≥ 1e24 (no debt sentinel) → null. */
export function decodeHealthFactor(raw: bigint): number | null {
  if (raw <= 0n || raw >= 10n ** 24n) return null;
  return Number(raw) / 1e18;
}

/**
 * getReserveData(asset) → (configuration, liquidityIndex, currentLiquidityRate, variableBorrowIndex,
 * currentVariableBorrowRate, currentStableBorrowRate, lastUpdateTimestamp, id, aTokenAddress,
 * stableDebtTokenAddress, variableDebtTokenAddress, …). aToken = word 8, variable debt token = word 10.
 */
export function decodeReserveTokens(hex: string | null | undefined): { aToken: string; variableDebtToken: string } | null {
  if (!hex || !hex.startsWith('0x')) return null;
  const clean = hex.slice(2);
  if (clean.length < 64 * 11) return null;
  const addr = (i: number) => `0x${clean.slice(i * 64 + 24, (i + 1) * 64)}`;
  const aToken = addr(8);
  const variableDebtToken = addr(10);
  const zero = /^0x0{40}$/;
  if (zero.test(aToken)) return null;
  return { aToken, variableDebtToken };
}

export interface SupplyLeg {
  symbol: 'WBTC' | 'wstETH';
  qty: number;
  priceUsd: number | null;
}

export interface MultiCollateralView {
  multi: boolean;
  /** single-collateral liquidation price (price / HF); null for multi-collateral (N/A) */
  liqPriceUsd: number | null;
  liqLabelSk: string;
  /** −(1 − 1/HF) % — the account-wide drop to liquidation */
  accountDropPct: number | null;
  legs: Array<SupplyLeg & { usd: number | null }>;
}

/** With 2+ active collaterals a single liquidation price is meaningless → `Likvidácia: N/A (multi-kolaterál)`. */
export function multiCollateralView(legs: readonly SupplyLeg[], healthFactor: number | null): MultiCollateralView {
  const active = legs.filter((l) => fin(l.qty) && l.qty > 0);
  const multi = active.length >= 2;
  const hf = fin(healthFactor) && healthFactor > 0 ? healthFactor : null;
  const accountDropPct = hf !== null ? -(1 - 1 / hf) * 100 : null;
  const only = active.length === 1 ? active[0] : null;
  const liqPriceUsd = !multi && only && hf !== null && fin(only.priceUsd) && only.priceUsd > 0 ? only.priceUsd / hf : null;
  const liqLabelSk = multi
    ? 'Likvidácia: N/A (multi-kolaterál)'
    : liqPriceUsd !== null
      ? `Likvidácia: $${Math.round(liqPriceUsd).toLocaleString('en-US')}`
      : 'Likvidácia: —';
  return {
    multi,
    liqPriceUsd,
    liqLabelSk,
    accountDropPct,
    legs: active.map((l) => ({ ...l, usd: fin(l.priceUsd) ? l.qty * l.priceUsd : null })),
  };
}

/** Smart Wallet (DeFi Saver) wins when set; otherwise Aave is read from the main Arbitrum address. */
export function pickAaveReadAddress(smartWallet: string | null | undefined, mainArbitrum: string | null | undefined): { address: string; source: 'SMART_WALLET' | 'MAIN_ARBITRUM' } | null {
  const ok = (a: string | null | undefined) => !!a && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
  if (ok(smartWallet)) return { address: smartWallet!.trim(), source: 'SMART_WALLET' };
  if (ok(mainArbitrum)) return { address: mainArbitrum!.trim(), source: 'MAIN_ARBITRUM' };
  return null;
}
