// Phase 1 — simple DeFi leverage module (advisory only: copyable commands, no execution).
// 67 % cold storage / max 33 % DeFi.

export type LeverageAssetKey = 'WBTC' | 'wstETH' | 'JitoSOL';

export interface LeverageAssetSpec {
  key: LeverageAssetKey;
  venueSk: string;
  maxLeverage: number;
  targetLtvPct: number;
  /** Auto-Repay trigger LTV → repay back to `repayToLtvPct`; JitoSOL has a manual alert instead */
  repayTriggerLtvPct: number;
  repayToLtvPct: number | null;
  manualAlert: boolean;
  /** liquidation threshold LTV (protocol parameter) used for the liquidation price */
  liqThresholdPct: number;
}

export const LEVERAGE_SPECS: Record<LeverageAssetKey, LeverageAssetSpec> = {
  WBTC: { key: 'WBTC', venueSk: 'Aave V3 · DeFi Saver · Arbitrum', maxLeverage: 1.4, targetLtvPct: 28.6, repayTriggerLtvPct: 55, repayToLtvPct: 40, manualAlert: false, liqThresholdPct: 78 },
  wstETH: { key: 'wstETH', venueSk: 'Aave V3 · DeFi Saver · Arbitrum', maxLeverage: 1.3, targetLtvPct: 23.1, repayTriggerLtvPct: 45, repayToLtvPct: 30, manualAlert: false, liqThresholdPct: 79 },
  JitoSOL: { key: 'JitoSOL', venueSk: 'Kamino · Solana', maxLeverage: 1.2, targetLtvPct: 16.7, repayTriggerLtvPct: 30, repayToLtvPct: null, manualAlert: true, liqThresholdPct: 65 },
};

export const MAX_DEFI_SHARE_PCT = 33;
export const BORROW_APY_BRAKE_PCT = 10;
export const S_BTC_BRAKE = 65;
export const LIQ_PROXIMITY_ALERT_PCT = 15;
export const UNWIND_LADDER_PCT = [33, 33, 100] as const;

export interface LeveragePositionInput {
  collateralQty: number;
  debtUsd: number;
  priceUsd: number | null;
  /** current USDC borrow APY in % (live) */
  borrowApyPct: number | null;
  sBtc: number;
  /** quantity of the asset the user is about to add this week (optional) */
  depositQty?: number;
}

export type LeverageAction = 'BOOST' | 'HOLD' | 'ADD_COLLATERAL_OR_REPAY' | 'UNWIND' | 'NO_POSITION' | 'NO_DATA';

export interface LeverageBox {
  spec: LeverageAssetSpec;
  action: LeverageAction;
  commandSk: string;
  ltvPct: number | null;
  liqPriceUsd: number | null;
  distanceToLiqPct: number | null;
  nearLiquidation: boolean;
  newBorrowAllowed: boolean;
  brakeReasonSk: string | null;
  unwindStepsUsd: number[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function ltvPct(collateralQty: number, debtUsd: number, priceUsd: number | null): number | null {
  if (!priceUsd || priceUsd <= 0 || collateralQty <= 0) return debtUsd > 0 ? Infinity : null;
  return r2((debtUsd / (collateralQty * priceUsd)) * 100);
}

export function liquidationPriceUsd(collateralQty: number, debtUsd: number, liqThresholdPct: number): number | null {
  if (collateralQty <= 0 || debtUsd <= 0) return null;
  return r2(debtUsd / (collateralQty * (liqThresholdPct / 100)));
}

/** 3-step unwind ladder: 33 % of debt → 33 % of the original debt → repay the rest (100 %). */
export function unwindLadder(debtUsd: number): number[] {
  if (debtUsd <= 0) return [];
  const s1 = r2(debtUsd * 0.33);
  const s2 = r2(debtUsd * 0.33);
  const s3 = r2(Math.max(0, debtUsd - s1 - s2));
  return [s1, s2, s3];
}

export function evaluateLeverageBox(key: LeverageAssetKey, i: LeveragePositionInput): LeverageBox {
  const spec = LEVERAGE_SPECS[key];
  const price = i.priceUsd && i.priceUsd > 0 ? i.priceUsd : null;
  const ltv = ltvPct(i.collateralQty, i.debtUsd, price);
  const liq = liquidationPriceUsd(i.collateralQty, i.debtUsd, spec.liqThresholdPct);
  const distanceToLiqPct = liq !== null && price ? r2(((price - liq) / price) * 100) : null;
  const nearLiquidation = distanceToLiqPct !== null && distanceToLiqPct <= LIQ_PROXIMITY_ALERT_PCT;
  const apyBrake = i.borrowApyPct !== null && i.borrowApyPct > BORROW_APY_BRAKE_PCT;
  const cycleBrake = i.sBtc > S_BTC_BRAKE;
  const brakeReasonSk = apyBrake
    ? `Borrow úrok ${i.borrowApyPct!.toFixed(2)} % > 10 %`
    : cycleBrake
      ? `S_BTC ${i.sBtc.toFixed(1)} > 65`
      : null;
  const newBorrowAllowed = brakeReasonSk === null;
  const base = { spec, ltvPct: ltv, liqPriceUsd: liq, distanceToLiqPct, nearLiquidation, newBorrowAllowed, brakeReasonSk };
  const label = key === 'JitoSOL' ? 'Kamino (JitoSOL)' : `DeFi Saver (${key})`;

  if (!price) {
    return { ...base, action: 'NO_DATA', commandSk: `${label}: čakám na živú cenu.`, unwindStepsUsd: [] };
  }
  const limit = spec.repayTriggerLtvPct;
  if (ltv !== null && ltv > limit) {
    const repayTo = spec.repayToLtvPct ?? spec.targetLtvPct;
    const repayUsd = r2(Math.max(0, i.debtUsd - (repayTo / 100) * i.collateralQty * price));
    const addQty = (repayTo > 0 ? i.debtUsd / (repayTo / 100) / price : 0) - i.collateralQty;
    return {
      ...base,
      action: 'ADD_COLLATERAL_OR_REPAY',
      commandSk: `${label}: LTV ${ltv.toFixed(1)} % > ${limit} % → Splať $${repayUsd.toFixed(2)} USDC alebo vlož ${fmtQty(addQty)} ${key}`,
      unwindStepsUsd: [],
    };
  }
  if (!newBorrowAllowed && i.debtUsd > 0) {
    const steps = unwindLadder(i.debtUsd);
    return {
      ...base,
      action: 'UNWIND',
      commandSk: `${label}: ${brakeReasonSk} → Unwind krok 1: splať $${steps[0].toFixed(2)} USDC (33 % → 33 % → 100 %)`,
      unwindStepsUsd: steps,
    };
  }
  const dep = Math.max(0, i.depositQty ?? 0);
  const totalCollQty = i.collateralQty + dep;
  if (totalCollQty <= 0) {
    return { ...base, action: 'NO_POSITION', commandSk: `${label}: žiadna pozícia — zapíš kolaterál.`, unwindStepsUsd: [] };
  }
  if (!newBorrowAllowed) {
    return { ...base, action: 'HOLD', commandSk: `${label}: ${brakeReasonSk} → nové požičiavanie vypnuté, drž 1.0×`, unwindStepsUsd: [] };
  }
  const targetDebt = (spec.targetLtvPct / 100) * totalCollQty * price;
  const extraBorrow = r2(Math.max(0, targetDebt - i.debtUsd));
  if (extraBorrow < 25) {
    return {
      ...base,
      action: 'HOLD',
      commandSk: `${label}: páka v cieli (LTV ${(ltv ?? 0).toFixed(1)} % / ${spec.targetLtvPct} %) — drž`,
      unwindStepsUsd: [],
    };
  }
  return {
    ...base,
    action: 'BOOST',
    commandSk: dep > 0
      ? `${label}: Vlož ${fmtQty(dep)} ${key} + Boost ${spec.maxLeverage.toFixed(1)}× (požičaj $${extraBorrow.toFixed(2)} USDC, cieľ LTV ${spec.targetLtvPct} %)`
      : `${label}: Boost ${spec.maxLeverage.toFixed(1)}× (požičaj $${extraBorrow.toFixed(2)} USDC, cieľ LTV ${spec.targetLtvPct} %)`,
    unwindStepsUsd: [],
  };
}

function fmtQty(q: number): string {
  const v = Math.max(0, q);
  return v >= 1 ? v.toFixed(2) : v.toFixed(4);
}

/** DeFi share of the combined position must stay ≤ 33 % (67 % cold storage). */
export function defiShareOk(coldUsd: number, defiUsd: number): { sharePct: number; ok: boolean } {
  const total = coldUsd + defiUsd;
  const sharePct = total > 0 ? r2((defiUsd / total) * 100) : 0;
  return { sharePct, ok: sharePct <= MAX_DEFI_SHARE_PCT };
}
