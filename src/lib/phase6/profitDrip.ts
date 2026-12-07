// Phase 6 — smooth Bull-run "Kvapkanie ziskov" + altcoin exit + loss lock (advisory only).
import { interpolate } from '@/lib/phase1/curves';
import type { AssetCategory } from '@/lib/advisorAssets';

export const PROFIT_DRIP_START_S = 62;
export const PROFIT_DRIP_FULL_S = 85;
export const PROFIT_DRIP_MAX_PCT = 15;
export const ALT_DRIP_MIN_PNL_PCT = 10;
export const ALT_DRIP_MIN_SURPLUS_USD = 25;
export const ALT_EXIT_START_S = 70;
export const ALT_EXIT_ZERO_S = 88;

/** Weekly profit drip % — continuous: 0 % at S_BTC 62 → 15 %/week at S_BTC ≥ 85 (Phase 7) (rounded to 0.1 %). */
export function profitDripPct(sBtc: number): number {
  const v = interpolate([[PROFIT_DRIP_START_S, 0], [PROFIT_DRIP_FULL_S, PROFIT_DRIP_MAX_PCT]], Number.isFinite(sBtc) ? sBtc : 0);
  return Math.round(v * 10) / 10;
}

/** Extra cap factor for Satellite / High-Beta above S_BTC 70: 1 → 0 smoothly at 88 (Phase 7) (caps still damped 2.5 pp/24h). */
export function altExitCapFactor(sBtc: number): number {
  return interpolate([[ALT_EXIT_START_S, 1], [ALT_EXIT_ZERO_S, 0]], Number.isFinite(sBtc) ? sBtc : 0);
}

export const isAltCategory = (c: AssetCategory | string) => c === 'SATELLITE' || c === 'HIGH_BETA';

export const LOSS_LOCK_BADGE_SK = 'Koniec cyklu — pozícia v strate (rozhodni ručne)';

/** Loss lock: alt in loss late in the cycle → badge only, never auto-sold. */
export function lossLockBadge(sBtc: number, category: AssetCategory | string, pnlPct: number | null): string | null {
  return sBtc > ALT_EXIT_START_S && isAltCategory(category) && pnlPct !== null && pnlPct < 0 ? LOSS_LOCK_BADGE_SK : null;
}

export interface DripAltInput {
  symbol: string;
  category: AssetCategory | string;
  quantity: number;
  valueUsd: number;
  avgCostUsd: number | null;
}

export interface DripVaultTarget {
  symbol: string;
  targetPct: number;
}

export interface ProfitDripPlan {
  active: boolean;
  pct: number;
  /** total USD to drip this week */
  totalUsd: number;
  /** step 1: repay DeFi leverage (USDC) */
  unwindUsd: number;
  /** step 2: into the 80/20 vault, split by the vault targets */
  toVault: Array<{ symbol: string; usd: number }>;
  sources: Array<{ symbol: string; pnlPct: number; surplusUsd: number; dripUsd: number }>;
  lossLocked: Array<{ symbol: string; pnlPct: number }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function planProfitDrip(input: {
  sBtc: number;
  alts: readonly DripAltInput[];
  defiDebtUsd: number;
  vaultTargets: readonly DripVaultTarget[];
}): ProfitDripPlan {
  const pct = profitDripPct(input.sBtc);
  const sources: ProfitDripPlan['sources'] = [];
  const lossLocked: ProfitDripPlan['lossLocked'] = [];
  for (const a of input.alts) {
    if (!isAltCategory(a.category) || !(a.quantity > 0) || !a.avgCostUsd || a.avgCostUsd <= 0) continue;
    const cost = a.avgCostUsd * a.quantity;
    const pnlPct = r2(((a.valueUsd - cost) / cost) * 100);
    const surplus = r2(a.valueUsd - cost);
    if (pnlPct < 0) {
      lossLocked.push({ symbol: a.symbol, pnlPct });
      continue;
    }
    if (pnlPct >= ALT_DRIP_MIN_PNL_PCT && surplus > ALT_DRIP_MIN_SURPLUS_USD) {
      sources.push({ symbol: a.symbol, pnlPct, surplusUsd: surplus, dripUsd: r2((surplus * pct) / 100) });
    }
  }
  const active = input.sBtc >= PROFIT_DRIP_START_S;
  const totalUsd = active ? r2(sources.reduce((s, x) => s + x.dripUsd, 0)) : 0;
  const unwindUsd = r2(Math.min(Math.max(0, input.defiDebtUsd), totalUsd));
  const rest = r2(totalUsd - unwindUsd);
  const tSum = input.vaultTargets.reduce((s, v) => s + Math.max(0, v.targetPct), 0);
  const toVault = tSum > 0 && rest > 0 ? input.vaultTargets.map((v) => ({ symbol: v.symbol, usd: r2((rest * Math.max(0, v.targetPct)) / tSum) })) : [];
  return { active, pct, totalUsd, unwindUsd, toVault, sources: active ? sources : [], lossLocked };
}
