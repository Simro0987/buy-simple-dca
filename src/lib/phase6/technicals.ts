// Phase 6 — free technicals from the daily candles the app already fetches (no paid APIs, no fixed numbers).

/** Wilder RSI over `period` daily closes (default 14). null when there is not enough history. */
export function rsiWilder(closes: readonly number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgG = gain / period;
  let avgL = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + Math.max(0, d)) / period;
    avgL = (avgL * (period - 1) + Math.max(0, -d)) / period;
  }
  if (avgL === 0) return avgG === 0 ? 50 : 100;
  return Math.round((100 - 100 / (1 + avgG / avgL)) * 10) / 10;
}

/**
 * Classic pivot S1 of the last 7 COMPLETED daily candles (the open candle is excluded):
 * P = (H + L + C) / 3, S1 = 2·P − H.
 */
export function weeklyPivotS1(candles: ReadonlyArray<{ high: number; low: number; close: number }>): number | null {
  if (candles.length < 8) return null;
  const w = candles.slice(-8, -1);
  const H = Math.max(...w.map((c) => c.high));
  const L = Math.min(...w.map((c) => c.low));
  const C = w[w.length - 1].close;
  if (!(H > 0 && L > 0 && C > 0)) return null;
  const P = (H + L + C) / 3;
  return Math.round((2 * P - H) * 100) / 100;
}
