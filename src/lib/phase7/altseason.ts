// Phase 7 — Altcoin Season Index (Blockchaincenter method) + BTC dominance. Pure helpers, no I/O.
// Index = % of the Top-50 altcoins (no stablecoins, no wrapped / staked / bridged / gold tokens)
// that outperformed BTC over the last 90 days. Free sources: CoinGecko (ranks, dominance) + Binance (90D candles).

export interface AltPerf {
  symbol: string;
  vsBtc90dPct: number | null;
}

export const ALTSEASON_TOP_N = 50;
export const ALTSEASON_MIN_SAMPLE = 30;
export const ALTSEASON_LS_KEY = 'phase7_altseason_last_known';
export const BTCD_LS_KEY = 'phase7_btc_dominance_last_known';

const NON_ALT_NAME = /(wrapped|staked|bridged|restaked|liquid staking|tokenized|gold|\bbtc\b|bitcoin)/i;

export function isEligibleAlt(c: { id: string; symbol: string; name: string }, stableIds: ReadonlySet<string>): boolean {
  if (stableIds.has(c.id)) return false;
  if (c.symbol.toLowerCase() === 'btc' || c.id === 'bitcoin') return false;
  return !NON_ALT_NAME.test(c.name);
}

/** 0–100 (rounded) or null when fewer than 30 altcoins have 90D data. */
export function altseasonIndex(perf: readonly AltPerf[]): number | null {
  const valid = perf.filter((p) => typeof p.vsBtc90dPct === 'number' && Number.isFinite(p.vsBtc90dPct)).slice(0, ALTSEASON_TOP_N);
  if (valid.length < ALTSEASON_MIN_SAMPLE) return null;
  const out = valid.filter((p) => (p.vsBtc90dPct as number) > 0).length;
  return Math.round((out / valid.length) * 100);
}

export type AltseasonTone = 'BITCOIN_SEASON' | 'NEUTRAL' | 'ALTCOIN_SEASON';
/** < 25 Bitcoin Season (blue/green) · 25–75 neutral · > 75 Altcoin Season (orange). */
export function altseasonTone(v: number): AltseasonTone {
  return v < 25 ? 'BITCOIN_SEASON' : v > 75 ? 'ALTCOIN_SEASON' : 'NEUTRAL';
}

export interface LastKnown {
  value: number;
  at: number;
}

/** Live value when valid (> 0 for BTC.D), else last known; never 0 / never invented. */
export function pickWithLastKnown(live: number | null | undefined, last: LastKnown | null, opts: { allowZero: boolean }): { value: number | null; isLastKnown: boolean } {
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && (opts.allowZero ? v >= 0 : v > 0);
  if (ok(live)) return { value: live, isLastKnown: false };
  if (last && ok(last.value)) return { value: last.value, isLastKnown: true };
  return { value: null, isLastKnown: false };
}

/** BTC dominance from CoinGecko /global → market_cap_percentage.btc (rounded to 0.1). */
export function parseBtcDominance(j: unknown): number | null {
  const v = (j as { data?: { market_cap_percentage?: { btc?: unknown } } })?.data?.market_cap_percentage?.btc;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 100 ? Math.round(v * 10) / 10 : null;
}
