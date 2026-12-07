import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { closesFromKlines } from '@/engines/btcRelative';
import {
  ALTSEASON_LS_KEY,
  ALTSEASON_TOP_N,
  BTCD_LS_KEY,
  altseasonIndex,
  isEligibleAlt,
  parseBtcDominance,
  pickWithLastKnown,
  type LastKnown,
} from '@/lib/phase7/altseason';

const BINANCE_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

async function getJson<T>(url: string, ms = 15000): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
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

async function closes91(pair: string): Promise<number[]> {
  for (const h of BINANCE_HOSTS) {
    const c = closesFromKlines(await getJson(`${h}/api/v3/klines?symbol=${pair}&interval=1d&limit=91`));
    if (c.length) return c;
  }
  return [];
}

function readLk(key: string): LastKnown | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as LastKnown | null;
    return v && typeof v.value === 'number' ? v : null;
  } catch {
    return null;
  }
}
function writeLk(key: string, value: number) {
  try {
    localStorage.setItem(key, JSON.stringify({ value, at: Date.now() }));
  } catch {
    // ignore
  }
}

type GeckoMarket = { id: string; symbol: string; name: string };

/** Live Altseason index + BTC.D (free: CoinGecko + Binance), cached 6 h; last known fallback, never 0. */
export function useMarketBreadth() {
  const q = useQuery({
    queryKey: ['phase7-market-breadth'],
    staleTime: 6 * 60 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const [global, markets, stables] = await Promise.all([
        getJson<unknown>('https://api.coingecko.com/api/v3/global'),
        getJson<GeckoMarket[]>('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=120&page=1'),
        getJson<GeckoMarket[]>('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&category=stablecoins&order=market_cap_desc&per_page=100&page=1'),
      ]);
      const btcDominance = parseBtcDominance(global);
      let altseason: number | null = null;
      if (Array.isArray(markets) && Array.isArray(stables)) {
        const stableIds = new Set(stables.map((s) => s.id));
        const alts = markets.filter((c) => isEligibleAlt(c, stableIds)).slice(0, ALTSEASON_TOP_N + 15);
        const btc = await closes91('BTCUSDT');
        if (btc.length >= 91) {
          const perf: Array<{ symbol: string; vsBtc90dPct: number | null }> = [];
          for (let i = 0; i < alts.length && perf.filter((p) => p.vsBtc90dPct !== null).length < ALTSEASON_TOP_N; i += 10) {
            const batch = alts.slice(i, i + 10);
            const res = await Promise.all(batch.map((c) => closes91(`${c.symbol.toUpperCase()}USDT`)));
            batch.forEach((c, k) => {
              const a = res[k];
              const ok = a.length >= 91;
              perf.push({ symbol: c.symbol, vsBtc90dPct: ok ? ((a[a.length - 1] / a[0]) / (btc[btc.length - 1] / btc[0]) - 1) * 100 : null });
            });
          }
          altseason = altseasonIndex(perf);
        }
      }
      return { btcDominance, altseason };
    },
  });
  useEffect(() => {
    if (q.data?.btcDominance) writeLk(BTCD_LS_KEY, q.data.btcDominance);
    if (q.data?.altseason !== null && q.data?.altseason !== undefined) writeLk(ALTSEASON_LS_KEY, q.data.altseason);
  }, [q.data]);
  return useMemo(
    () => ({
      altseason: pickWithLastKnown(q.data?.altseason ?? null, readLk(ALTSEASON_LS_KEY), { allowZero: true }),
      btcDominance: pickWithLastKnown(q.data?.btcDominance ?? null, readLk(BTCD_LS_KEY), { allowZero: false }),
    }),
    [q.data],
  );
}
