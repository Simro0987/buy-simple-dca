import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { pickApyTags, type ApyTag, type LlamaYieldRow } from '@/lib/phase1/apy';

const LS_KEY = 'phase1_apy_last_known';

function readLast(): Record<string, ApyTag> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Record<string, ApyTag>;
  } catch {
    return {};
  }
}

/** Live APY tags (DefiLlama Yields), cached 30 min; falls back to the last known value, never 0. */
export function useLiveApy(): { tags: Record<string, ApyTag & { lastKnown?: boolean }>; loading: boolean } {
  const q = useQuery({
    queryKey: ['phase1-live-apy'],
    staleTime: 30 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 12000);
      try {
        const res = await fetch('https://yields.llama.fi/pools', { signal: ctrl.signal });
        if (!res.ok) throw new Error('DefiLlama nedostupné');
        const j = (await res.json()) as { data?: LlamaYieldRow[] };
        return pickApyTags(j.data ?? []);
      } finally {
        clearTimeout(t);
      }
    },
  });
  useEffect(() => {
    if (q.data && Object.keys(q.data).length > 0) {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify({ ...readLast(), ...q.data }));
      } catch {
        // ignore
      }
    }
  }, [q.data]);
  const tags = useMemo(() => {
    const last = readLast();
    const out: Record<string, ApyTag & { lastKnown?: boolean }> = {};
    for (const [k, v] of Object.entries(last)) out[k] = { ...v, lastKnown: true };
    for (const [k, v] of Object.entries(q.data ?? {})) out[k] = v;
    return out;
  }, [q.data]);
  return { tags, loading: q.isLoading };
}
