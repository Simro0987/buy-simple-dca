// Phase 8 — data hooks: RWA universe / macro (VIX, S&P vs 200D) / ETF holdings files (GitHub Action, last-file
// fallback), live Jupiter prices for the top RWA mints, live Kamino position and local prefs.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RwaMacroFile, RwaUniverseFile } from '@/lib/phase8/rwaEngine';
import type { EtfHoldingsFile } from '@/lib/phase8/etfLookThrough';
import { fetchKaminoPosition, type KaminoPosition } from '@/lib/phase8/kamino';
import { PHASE8_PREFS_EVENT, readPhase8Prefs, type Phase8Prefs } from '@/lib/phase8/prefs';

const RAW = 'https://raw.githubusercontent.com/Simro0987/buy-simple-dca/main/public/data/';

async function getJson<T>(url: string, ms = 12000): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-cache' });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Newest of the live repo file (raw GitHub, refreshed by the Action) and the bundled copy. */
export async function fetchDataFile<T extends { generatedAt?: string }>(name: string): Promise<T | null> {
  const [raw, local] = await Promise.all([getJson<T>(RAW + name), getJson<T>(`/data/${name}`)]);
  if (raw && local) return (raw.generatedAt ?? '') >= (local.generatedAt ?? '') ? raw : local;
  return raw ?? local;
}

export function useRwaData() {
  const q = useQuery({
    queryKey: ['phase8-rwa-files'],
    queryFn: async () => {
      const [universe, macro, etf] = await Promise.all([
        fetchDataFile<RwaUniverseFile>('rwa-universe.json'),
        fetchDataFile<RwaMacroFile>('rwa-macro.json'),
        fetchDataFile<EtfHoldingsFile>('etf-holdings.json'),
      ]);
      return { universe, macro, etf };
    },
    staleTime: 6 * 3600_000,
    gcTime: 12 * 3600_000,
    retry: 1,
  });
  const tokens = q.data?.universe?.tokens ?? [];
  const mints = tokens.filter((t) => t.solanaMint).slice(0, 40).map((t) => t.solanaMint!) ;
  const px = useQuery({
    queryKey: ['phase8-rwa-px', mints.join(',')],
    enabled: mints.length > 0,
    queryFn: async () => {
      const j = await getJson<Record<string, { usdPrice?: number }>>(`https://lite-api.jup.ag/price/v3?ids=${mints.join(',')}`);
      const out: Record<string, number> = {};
      for (const t of tokens) {
        const p = t.solanaMint ? j?.[t.solanaMint]?.usdPrice : undefined;
        if (typeof p === 'number' && p > 0) out[t.symbol] = p;
      }
      return out;
    },
    staleTime: 10 * 60_000,
    retry: 1,
  });
  return { universe: q.data?.universe ?? null, macro: q.data?.macro ?? null, etf: q.data?.etf ?? null, livePx: px.data ?? {}, loading: q.isLoading };
}

export function usePhase8Prefs(): Phase8Prefs {
  const [p, setP] = useState<Phase8Prefs>(() => readPhase8Prefs());
  useEffect(() => {
    const on = () => setP(readPhase8Prefs());
    window.addEventListener(PHASE8_PREFS_EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(PHASE8_PREFS_EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  return p;
}

const KAMINO_LS = 'phase8_kamino_last_known';
export function useKaminoPosition(wallet: string | null) {
  const q = useQuery({
    queryKey: ['phase8-kamino', wallet],
    enabled: !!wallet,
    queryFn: async () => {
      const pos = await fetchKaminoPosition(wallet!);
      try {
        localStorage.setItem(KAMINO_LS, JSON.stringify({ at: new Date().toISOString(), pos }));
      } catch {
        /* ignore */
      }
      return pos;
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });
  let lastKnown: { at: string; pos: KaminoPosition | null } | null = null;
  if (q.isError) {
    try {
      const j = JSON.parse(localStorage.getItem(KAMINO_LS) ?? 'null');
      if (j?.pos?.wallet === wallet) lastKnown = j;
    } catch {
      /* ignore */
    }
  }
  return {
    position: q.data ?? lastKnown?.pos ?? null,
    error: q.isError ? `Kamino API nedostupné${lastKnown ? ` — posledná známa hodnota (${lastKnown.at.slice(0, 16).replace('T', ' ')} UTC)` : ''}` : null,
    loading: q.isLoading && !!wallet,
  };
}
