// Phase 9 — dynamic 7D Limit depth from the asset's 14D ATR (% of spot). Higher ATR → deeper below spot.
export const ATR_LIMIT_MIN_DEPTH_PCT = 1.5;
export const ATR_LIMIT_MAX_DEPTH_PCT = 15;
/** depth = 1.0 × ATR% (clamped) */
export const ATR_LIMIT_MULTIPLIER = 1.0;

export interface AtrLimit {
  atrPct: number;
  depthPct: number;
  limitPriceUsd: number;
  clamped: boolean;
}

export function atrLimitDepth(spotUsd: number | null | undefined, atr14dUsd: number | null | undefined): AtrLimit | null {
  if (!spotUsd || !atr14dUsd || !(spotUsd > 0) || !(atr14dUsd > 0)) return null;
  const atrPct = (atr14dUsd / spotUsd) * 100;
  const raw = ATR_LIMIT_MULTIPLIER * atrPct;
  const depthPct = Math.max(ATR_LIMIT_MIN_DEPTH_PCT, Math.min(ATR_LIMIT_MAX_DEPTH_PCT, raw));
  const px = spotUsd * (1 - depthPct / 100);
  return {
    atrPct: Math.round(atrPct * 100) / 100,
    depthPct: Math.round(depthPct * 100) / 100,
    limitPriceUsd: Number(Math.max(0.00000001, px).toFixed(spotUsd >= 100 ? 2 : spotUsd >= 1 ? 4 : 8)),
    clamped: depthPct !== raw,
  };
}
