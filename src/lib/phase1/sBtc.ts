// Phase 1 — S_BTC composition. Fear & Greed is only a supplementary sentiment input (max 10 % weight).

export const FG_MAX_WEIGHT = 0.1;

export function composeSBtc(p: {
  pValuation: number;
  pMomentum: number;
  pTime: number;
  fearGreed: number | null | undefined;
}): number {
  const fg = typeof p.fearGreed === 'number' && Number.isFinite(p.fearGreed) ? Math.max(0, Math.min(100, p.fearGreed)) : null;
  const raw =
    fg === null
      ? 0.55 * p.pValuation + 0.35 * p.pMomentum + 0.1 * p.pTime
      : 0.5 * p.pValuation + 0.3 * p.pMomentum + 0.1 * p.pTime + FG_MAX_WEIGHT * fg;
  return Math.round(Math.max(0, Math.min(100, raw)) * 10) / 10;
}
