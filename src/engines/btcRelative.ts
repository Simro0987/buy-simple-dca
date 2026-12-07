// Phase 3 — 90-day TOKEN/BTC relative performance ("krvácanie voči BTC").
// Sources (free, keyless): Binance public klines 1d/limit 90 (direct TOKENBTC pair, else TOKENUSDT ÷ BTCUSDT),
// host order data-api.binance.vision → api.binance.com (geo-blocked in some regions, HTTP 451),
// fallback CoinGecko market_chart vs_currency=btc, days=90. Last known value cached; never invented.

export const BLEED_VS_BTC_PCT = -25;
export const STRONG_SCORE = 70;
const BINANCE_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const LS_KEY = 'phase2_btc_rel_90d_last_known';
const TTL_MS = 6 * 60 * 60 * 1000;

export interface RelPerf {
  symbol: string;
  vsBtc90dPct: number;
  source: 'Binance TOKENBTC' | 'Binance TOKENUSDT/BTCUSDT' | 'CoinGecko';
  at: number;
  lastKnown?: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Binance kline rows → daily closes (index 4). */
export function closesFromKlines(rows: unknown): number[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => (Array.isArray(r) ? Number(r[4]) : NaN)).filter((x) => Number.isFinite(x) && x > 0);
}

/** % change of a TOKEN/BTC series over the window (first → last). null when < 60 points. */
export function relChangePct(series: readonly number[]): number | null {
  if (series.length < 60) return null;
  const first = series[0];
  const last = series[series.length - 1];
  return first > 0 && last > 0 ? r2((last / first - 1) * 100) : null;
}

/** TOKENUSDT ÷ BTCUSDT aligned from the end (same daily candles). */
export function ratioSeries(tokenUsd: readonly number[], btcUsd: readonly number[]): number[] {
  const n = Math.min(tokenUsd.length, btcUsd.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = tokenUsd[tokenUsd.length - n + i];
    const b = btcUsd[btcUsd.length - n + i];
    if (t > 0 && b > 0) out.push(t / b);
  }
  return out;
}

/** CoinGecko market_chart (vs_currency=btc) → closes. */
export function closesFromCoinGecko(j: { prices?: Array<[number, number]> } | null): number[] {
  return (j?.prices ?? []).map((p) => Number(p[1])).filter((x) => Number.isFinite(x) && x > 0);
}

/** Held altcoin bleeding vs BTC AND without strong fundamentals/score → removal flag. */
export function isBtcBleeder(vsBtc90dPct: number | null, score: number | null): boolean {
  if (vsBtc90dPct === null || vsBtc90dPct > BLEED_VS_BTC_PCT) return false;
  return score === null || score < STRONG_SCORE;
}

async function getJson<T>(url: string): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function binanceCloses(pair: string): Promise<number[]> {
  for (const h of BINANCE_HOSTS) {
    const c = closesFromKlines(await getJson(`${h}/api/v3/klines?symbol=${pair}&interval=1d&limit=90`));
    if (c.length) return c;
  }
  return [];
}

function readCache(): Record<string, RelPerf> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Record<string, RelPerf>;
  } catch {
    return {};
  }
}

/**
 * 90D TOKEN/BTC for one token. `binanceBase` e.g. 'LINK' (null → skip Binance), `geckoId` for the fallback.
 * Fresh cache (< 6 h) is reused; on total failure the last known value is returned flagged `lastKnown`.
 */
export async function fetchVsBtc90d(symbol: string, binanceBase: string | null, geckoId: string | null): Promise<RelPerf | null> {
  const cache = readCache();
  const hit = cache[symbol];
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  let res: RelPerf | null = null;
  if (binanceBase) {
    const direct = relChangePct(await binanceCloses(`${binanceBase}BTC`));
    if (direct !== null) res = { symbol, vsBtc90dPct: direct, source: 'Binance TOKENBTC', at: Date.now() };
    else {
      const [t, b] = await Promise.all([binanceCloses(`${binanceBase}USDT`), binanceCloses('BTCUSDT')]);
      const v = relChangePct(ratioSeries(t, b));
      if (v !== null) res = { symbol, vsBtc90dPct: v, source: 'Binance TOKENUSDT/BTCUSDT', at: Date.now() };
    }
  }
  if (!res && geckoId) {
    const v = relChangePct(closesFromCoinGecko(await getJson(`https://api.coingecko.com/api/v3/coins/${geckoId}/market_chart?vs_currency=btc&days=90&interval=daily`)));
    if (v !== null) res = { symbol, vsBtc90dPct: v, source: 'CoinGecko', at: Date.now() };
  }
  if (res) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ ...readCache(), [symbol]: res }));
    } catch {
      // ignore
    }
    return res;
  }
  return hit ? { ...hit, lastKnown: true } : null;
}
