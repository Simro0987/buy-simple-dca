// Phase 8.5 — NUPL from MVRV (display only, never part of S_BTC): NUPL = 1 − 1/MVRV.
export function nuplFromMvrv(mvrv: number | null | undefined): number | null {
  if (typeof mvrv !== 'number' || !Number.isFinite(mvrv) || mvrv <= 0) return null;
  return 1 - 1 / mvrv;
}

export function nuplBandSk(nupl: number): string {
  const pct = nupl * 100;
  if (pct < 0) return 'Kapitulácia';
  if (pct < 25) return 'Nádej/Strach';
  if (pct < 50) return 'Optimizmus';
  if (pct <= 75) return 'Viera';
  return 'Eufória';
}
