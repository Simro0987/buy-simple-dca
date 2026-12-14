// Phase 8.5 — smooth weekly Collateral DCA + Borrow DCA and dynamic Auto-Repay / Auto-Boost recommendation
// (DeFi Saver / Kamino). Pure functions, advisory only.
import type { LeverageAssetKey } from '@/lib/phase1/leverage';

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const SOL_GAS_RESERVE = 0.05;
export const DEFI_CAP_PCT = 33;
export const SAFE_LTV_PCT = 40;
export const SAFE_HF = 1.5;
export const BORROW_MIN_USD = 50;
export const AUTOMATION_MIN_COLLATERAL_USD = 500;
export const SETTING_ALERT_SHIFT_PCT = 25;

/** Collateral DCA share of this week's buy routed to DeFi: 100 % at S_BTC 0 → 0 % at S_BTC ≥ 50. */
export function collateralDcaShare(sBtc: number): number {
  return clamp01((50 - sBtc) / 50);
}

/** Linear apyFactor: 1.0 at Borrow APY ≤ 4 % → 0.0 at ≥ 8 %. Unknown APY → null (no borrow order). */
export function apyFactor(apyPct: number | null): number | null {
  if (apyPct === null || !Number.isFinite(apyPct)) return null;
  return clamp01((8 - apyPct) / 4);
}

/** Weekly tranche fraction of free borrow capacity: 0.35 × clamp((45 − S_BTC)/45, 0, 1) × apyFactor. */
export function borrowTrancheFactor(sBtc: number, apyPct: number | null): number | null {
  const f = apyFactor(apyPct);
  return f === null ? null : 0.35 * clamp01((45 - sBtc) / 45) * f;
}

export interface CollateralDcaInput {
  key: LeverageAssetKey;
  sBtc: number;
  /** this week's buy of the asset (units) */
  weeklyBuyQty: number;
  /** units held outside DeFi (wallet / cold) */
  heldQty: number;
  collateralQty: number;
  priceUsd: number | null;
}

export interface CollateralDcaPlan {
  share: number;
  qty: number;
  usd: number;
  coldQty: number;
}

/** DeFi share after the plan uses collateral / (collateral + held outside). Only if DeFi share < 33 %. */
export function planCollateralDca(i: CollateralDcaInput): CollateralDcaPlan | null {
  const share = collateralDcaShare(i.sBtc);
  if (!(share > 0) || !i.priceUsd || i.priceUsd <= 0) return null;
  const total = i.collateralQty + Math.max(0, i.heldQty);
  const defiPct = total > 0 ? (i.collateralQty / total) * 100 : 0;
  if (defiPct >= DEFI_CAP_PCT) return null;
  // available = this week's buy if there is one, else the held tokens (gradual DCA replaces the one-off 33 %)
  let avail = i.weeklyBuyQty > 0 ? Math.min(i.weeklyBuyQty, i.heldQty > 0 ? i.heldQty : i.weeklyBuyQty) : Math.max(0, i.heldQty);
  if (i.key === 'JitoSOL') avail = Math.min(avail, Math.max(0, i.heldQty + i.weeklyBuyQty - SOL_GAS_RESERVE));
  // never exceed the 33 % DeFi cap: (C + x) / (C + held + buy) ≤ 0.33
  const base = i.collateralQty + Math.max(0, i.heldQty);
  const room = Math.max(0, (DEFI_CAP_PCT / 100) * base - i.collateralQty) / (1 - DEFI_CAP_PCT / 100);
  const qty = Math.floor(Math.min(avail * share, room) * 1e6) / 1e6;
  if (!(qty > 0)) return null;
  return { share, qty, usd: qty * i.priceUsd, coldQty: Math.max(0, avail - qty) };
}

export interface BorrowDcaInput {
  sBtc: number;
  borrowApyPct: number | null;
  collateralQty: number;
  newCollateralQty: number;
  debtUsd: number;
  priceUsd: number | null;
  targetLtvPct: number;
  healthFactor: number | null;
}

export interface BorrowDcaPlan {
  freeCapacityUsd: number;
  trancheUsd: number;
  factor: number;
  show: boolean;
}

export function planBorrowDca(i: BorrowDcaInput): BorrowDcaPlan | null {
  if (!i.priceUsd || i.priceUsd <= 0) return null;
  const V = (i.collateralQty + Math.max(0, i.newCollateralQty)) * i.priceUsd;
  if (!(V > 0)) return null;
  const ltvAfter = (i.debtUsd / V) * 100;
  const hfSafe = i.debtUsd <= 0 || (i.healthFactor !== null && i.healthFactor >= SAFE_HF);
  if (!hfSafe || !(ltvAfter < i.targetLtvPct)) return null;
  const free = Math.max(0, (i.targetLtvPct / 100) * V - i.debtUsd);
  const factor = borrowTrancheFactor(i.sBtc, i.borrowApyPct);
  if (factor === null) return null;
  const tranche = free * factor;
  return { freeCapacityUsd: free, trancheUsd: Math.floor(tranche * 100) / 100, factor, show: tranche >= BORROW_MIN_USD };
}

// ── Auto-Repay / Auto-Boost (Ratio = collateral / debt × 100) ─────────────────

export interface AutomationInput {
  key: LeverageAssetKey;
  sBtc: number;
  borrowApyPct: number | null;
  collateralUsd: number;
}

export interface AutomationRec {
  available: boolean;
  c: number;
  repayTriggerPct: number;
  repayTargetPct: number;
  boostOn: boolean;
  boostTargetPct: number;
  boostTriggerPct: number;
}

const OFFSET: Record<LeverageAssetKey, number> = { WBTC: 0, wstETH: 30, JitoSOL: 60 };
export const round5 = (x: number) => Math.round(x / 5) * 5;

export function recommendAutomation(i: AutomationInput): AutomationRec {
  const c = clamp01(i.sBtc / 60);
  const off = OFFSET[i.key];
  const boostTarget = round5(350 + 150 * c + off);
  return {
    available: i.collateralUsd >= AUTOMATION_MIN_COLLATERAL_USD,
    c,
    repayTriggerPct: round5(180 + 40 * c + off),
    repayTargetPct: round5(250 + 50 * c + off),
    boostOn: i.sBtc < 55 && i.borrowApyPct !== null && i.borrowApyPct < 8,
    boostTargetPct: boostTarget,
    boostTriggerPct: boostTarget + 100,
  };
}

export interface AutomationBaseline {
  repayTriggerPct: number;
  repayTargetPct: number;
  boostOn: boolean;
  boostTargetPct: number;
  boostTriggerPct: number;
}

/** Alert only when a recommended Ratio moved ≥ 25 points vs the stored baseline, or Auto-Boost on/off changed. */
export function automationChanged(prev: AutomationBaseline | null, next: AutomationRec): boolean {
  if (!prev) return false;
  if (prev.boostOn !== next.boostOn) return true;
  const d = (a: number, b: number) => Math.abs(a - b) >= SETTING_ALERT_SHIFT_PCT;
  return d(prev.repayTriggerPct, next.repayTriggerPct) || d(prev.repayTargetPct, next.repayTargetPct) || (next.boostOn && (d(prev.boostTargetPct, next.boostTargetPct) || d(prev.boostTriggerPct, next.boostTriggerPct)));
}

export const automationBaselineOf = (r: AutomationRec): AutomationBaseline => ({
  repayTriggerPct: r.repayTriggerPct,
  repayTargetPct: r.repayTargetPct,
  boostOn: r.boostOn,
  boostTargetPct: r.boostTargetPct,
  boostTriggerPct: r.boostTriggerPct,
});

export const AUTOMATION_LS_PREFIX = 'phase85_automation_baseline_';
export function readAutomationBaseline(key: string): AutomationBaseline | null {
  try {
    const j = JSON.parse(localStorage.getItem(AUTOMATION_LS_PREFIX + key) ?? 'null');
    return j && typeof j.repayTriggerPct === 'number' ? (j as AutomationBaseline) : null;
  } catch {
    return null;
  }
}
export function writeAutomationBaseline(key: string, b: AutomationBaseline): void {
  try {
    localStorage.setItem(AUTOMATION_LS_PREFIX + key, JSON.stringify(b));
  } catch {
    /* ignore */
  }
}
