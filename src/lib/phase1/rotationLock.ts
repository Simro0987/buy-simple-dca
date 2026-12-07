// Phase 1 — loss lock for rotations / trims + TP1–TP3 from WACB.

export const ROTATION_MIN_PNL_USD_PCT = 10;
export const ROTATION_CAP_OVERSHOOT_PP = 3;
export const ROTATION_MIN_USD = 25;
export const PROFIT_LOCK_PCT = 15;

export interface RotationLockInput {
  pnlUsdPct: number | null;
  gainVsBtcPct: number | null;
  rotateToBtc: boolean;
  sharePct: number;
  dynamicCapPct: number | null;
  rotateUsd: number;
}

export interface RotationLockResult {
  allowed: boolean;
  inProfit: boolean;
  overCap: boolean;
  bigEnough: boolean;
  /** over the cap but in a loss → never sell, only set new DCA to $0 */
  passiveDcaZero: boolean;
  reasonSk: string;
}

/** A rotation/trim may be shown ONLY when all 3 conditions hold at once. */
export function evaluateRotationLock(i: RotationLockInput): RotationLockResult {
  const inProfitUsd = i.pnlUsdPct !== null && i.pnlUsdPct >= ROTATION_MIN_PNL_USD_PCT;
  const inProfitBtc = i.rotateToBtc && i.gainVsBtcPct !== null && i.gainVsBtcPct >= 0;
  const inProfit = inProfitUsd || inProfitBtc;
  const overCap = i.dynamicCapPct !== null && i.sharePct >= i.dynamicCapPct + ROTATION_CAP_OVERSHOOT_PP;
  const bigEnough = Number.isFinite(i.rotateUsd) && i.rotateUsd >= ROTATION_MIN_USD;
  const allowed = inProfit && overCap && bigEnough;
  const passiveDcaZero = !inProfit && i.dynamicCapPct !== null && i.sharePct > i.dynamicCapPct;
  let reasonSk = 'Rotácia povolená (zisk + strop +3 % + min. $25).';
  if (!allowed) {
    if (passiveDcaZero) reasonSk = 'Nad stropom v mínuse — nepredávať, nové DCA $0.';
    else if (!inProfit) reasonSk = 'Pozícia nie je v zisku (+10 % USD / ≥ 0 % voči BTC).';
    else if (!overCap) reasonSk = 'Strop neprekročený o +3 %.';
    else reasonSk = `Rotácia pod $${ROTATION_MIN_USD} — preskočené.`;
  }
  return { allowed, inProfit, overCap, bigEnough, passiveDcaZero, reasonSk };
}

/** USD to trim so the share returns to the dynamic cap. */
export function trimToCapUsd(valueUsd: number, sharePct: number, capPct: number): number {
  if (!(sharePct > 0) || !(valueUsd > 0) || sharePct <= capPct) return 0;
  const totalUsd = (valueUsd / sharePct) * 100;
  return Math.round(((sharePct - capPct) / 100) * totalUsd * 100) / 100;
}

export interface TakeProfitTargets {
  wacb: number;
  lockPriceUsd: number;
  locked: boolean;
  tp: Array<{ label: 'TP1' | 'TP2' | 'TP3'; gainPct: number; priceUsd: number; sellPct: number; hit: boolean }>;
}

export const TP_LEVELS = [
  { label: 'TP1', gainPct: 25, sellPct: 10 },
  { label: 'TP2', gainPct: 50, sellPct: 15 },
  { label: 'TP3', gainPct: 100, sellPct: 25 },
] as const;

/** TP1/TP2/TP3 derived from WACB; while price < WACB × 1.15 profit-taking is locked ("Zisk pod limitom"). */
export function computeTakeProfits(wacb: number | null, priceUsd: number | null): TakeProfitTargets | null {
  if (!wacb || wacb <= 0) return null;
  const p = priceUsd && priceUsd > 0 ? priceUsd : 0;
  const lockPriceUsd = wacb * (1 + PROFIT_LOCK_PCT / 100);
  return {
    wacb,
    lockPriceUsd,
    locked: p < lockPriceUsd,
    tp: TP_LEVELS.map((l) => {
      const priceUsdTp = wacb * (1 + l.gainPct / 100);
      return { label: l.label, gainPct: l.gainPct, priceUsd: priceUsdTp, sellPct: l.sellPct, hit: p >= priceUsdTp };
    }),
  };
}
