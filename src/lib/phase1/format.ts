// Phase 1 — UI number formatting: never more than 2 decimals.

export function fmtNum(v: number | null | undefined, decimals = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const d = Math.max(0, Math.min(2, decimals));
  return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d });
}

export function fmtPct(v: number | null | undefined, decimals = 1, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const d = Math.max(0, Math.min(2, decimals));
  const s = v.toFixed(d);
  return `${signed && v > 0 ? '+' : ''}${s} %`;
}

export function fmtUsd(v: number | null | undefined, decimals?: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const d = decimals ?? (Math.abs(v) >= 1000 ? 0 : 2);
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: Math.min(2, d) })}`;
}

/** 14D ATR → limit discount %: limit = spot − 0.85 × ATR (same factor as the execution engine). */
export const ATR_LIMIT_FACTOR = 0.85;
export function atrLimitDiscountPct(atr14dUsd: number | null | undefined, priceUsd: number | null | undefined): number | null {
  if (!atr14dUsd || !priceUsd || atr14dUsd <= 0 || priceUsd <= 0) return null;
  return Math.round(((ATR_LIMIT_FACTOR * atr14dUsd) / priceUsd) * 10000) / 100;
}
