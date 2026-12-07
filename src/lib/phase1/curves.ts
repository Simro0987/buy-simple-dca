// Phase 1 — smooth (continuous) curves over S_BTC 0–100 + anti-whipsaw damping.
// Pure, deterministic, no market data inside: callers pass live S_BTC.

export type Anchor = readonly [x: number, y: number];

/** Piecewise-linear, continuous interpolation through sorted anchors (clamped at the ends). */
export function interpolate(anchors: readonly Anchor[], x: number): number {
  if (anchors.length === 0) return 0;
  if (!Number.isFinite(x)) return anchors[0][1];
  if (x <= anchors[0][0]) return anchors[0][1];
  const last = anchors[anchors.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 1; i < anchors.length; i++) {
    const [x1, y1] = anchors[i];
    if (x <= x1) {
      const [x0, y0] = anchors[i - 1];
      const t = x1 === x0 ? 1 : (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return last[1];
}

const clampS = (s: number) => Math.max(0, Math.min(100, Number.isFinite(s) ? s : 50));

/** Cap multiplier vs. the static base cap: full cap while cheap, shrinking smoothly as the cycle heats up. */
export const CAP_MULTIPLIER_CURVE: readonly Anchor[] = [
  [0, 1.0],
  [40, 1.0],
  [65, 0.8],
  [86, 0.5],
  [100, 0.3],
];

/** Dynamic position cap (% of DCA portfolio) for an asset with a static base cap. */
export function dynamicCapPct(baseCapPct: number | null, sBtc: number): number | null {
  if (baseCapPct === null || !Number.isFinite(baseCapPct)) return null;
  return round2(baseCapPct * interpolate(CAP_MULTIPLIER_CURVE, clampS(sBtc)));
}

/**
 * Weekly ammo pace (% of Bear-ammo vault moved per week).
 * Positive = draw ammo INTO BTC (cheap), negative = drip OUT of ARB WBTC into the vault (expensive).
 * Continuous replacement of the former zone step table (+8 / +5 / +2.5 / 0 / -2 / -4 / -6).
 */
export const AMMO_PACE_CURVE: readonly Anchor[] = [
  [0, 8],
  [10, 8],
  [20, 5],
  [32.5, 2.5],
  [40, 0],
  [70, 0],
  [82, -2],
  [90, -4],
  [97, -6],
  [100, -6],
];
export function ammoPacePct(sBtc: number): number {
  return round2(interpolate(AMMO_PACE_CURVE, clampS(sBtc)));
}

/** Share (%) of the profit above WACB that is skimmed per review; 0 until the cycle is hot. */
export const PROFIT_SKIM_CURVE: readonly Anchor[] = [
  [0, 0],
  [65, 0],
  [78, 10],
  [86, 20],
  [94, 35],
  [100, 50],
];
export function profitSkimPct(sBtc: number): number {
  return round2(interpolate(PROFIT_SKIM_CURVE, clampS(sBtc)));
}

export const MAX_MOVE_PP_PER_24H = 2.5;

export interface DampedValue {
  value: number;
  ts: number; // epoch ms of the last applied value
}

/**
 * Anti-whipsaw: a target weight / cap may move at most `maxPpPer24h` percentage points per 24 h
 * (pro-rata by elapsed time). First observation passes through unchanged.
 */
export function dampTowards(
  prev: DampedValue | null | undefined,
  target: number,
  nowMs: number,
  maxPpPer24h = MAX_MOVE_PP_PER_24H,
): DampedValue {
  if (!Number.isFinite(target)) return prev ?? { value: 0, ts: nowMs };
  if (!prev || !Number.isFinite(prev.value) || !Number.isFinite(prev.ts)) {
    return { value: round2(target), ts: nowMs };
  }
  const elapsedH = Math.max(0, (nowMs - prev.ts) / 3_600_000);
  const allowed = (maxPpPer24h * elapsedH) / 24;
  const delta = target - prev.value;
  if (Math.abs(delta) <= allowed) return { value: round2(target), ts: nowMs };
  return { value: round2(prev.value + Math.sign(delta) * allowed), ts: nowMs };
}

/** Damp a whole map of values (e.g. target weights per symbol). */
export function dampMap(
  prev: Record<string, DampedValue> | null | undefined,
  targets: Record<string, number>,
  nowMs: number,
  maxPpPer24h = MAX_MOVE_PP_PER_24H,
): Record<string, DampedValue> {
  const out: Record<string, DampedValue> = {};
  for (const [k, v] of Object.entries(targets)) out[k] = dampTowards(prev?.[k], v, nowMs, maxPpPer24h);
  return out;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
