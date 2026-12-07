import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { buildShifterMarkets, type LlamaLendBorrowLite, type LlamaPoolLite, type ShifterMarket } from '@/lib/phase7/loanShifter';
import { pickApyTags, pickKaminoUsdcBorrowApy, type ApyTag, type KaminoBorrowApy, type LlamaBorrowRow, type LlamaYieldRow } from '@/lib/phase1/apy';

const LS_KEY = 'phase1_apy_last_known';
const LS_KAMINO = 'phase1_kamino_borrow_last_known';
const LS_SHIFTER = 'phase7_loan_shifter_last_known';

function readShifter(): { at: number; markets: ShifterMarket[] } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LS_SHIFTER) ?? 'null') as { at: number; markets: ShifterMarket[] } | null;
    return v && Array.isArray(v.markets) && v.markets.length > 0 ? v : null;
  } catch {
    return null;
  }
}

function readKamino(): KaminoBorrowApy | null {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KAMINO) ?? 'null') as KaminoBorrowApy | null;
    return v && typeof v.borrowApyPct === 'number' && v.borrowApyPct > 0 ? v : null;
  } catch {
    return null;
  }
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Kamino USDC borrow rows: /poolsBorrow (may require a paid plan) → free /lendBorrow joined by pool id. */
async function fetchBorrowRows(signal: AbortSignal): Promise<LlamaBorrowRow[]> {
  const pb = await getJson<{ data?: LlamaBorrowRow[] }>('https://yields.llama.fi/poolsBorrow', signal);
  if (pb?.data && pb.data.length > 0) return pb.data;
  const lb = await getJson<LlamaBorrowRow[]>('https://yields.llama.fi/lendBorrow', signal);
  return Array.isArray(lb) ? lb : [];
}

function readLast(): Record<string, ApyTag> {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) ?? '{}') as Record<string, ApyTag>;
  } catch {
    return {};
  }
}

/** Live APY tags (DefiLlama Yields), cached 30 min; falls back to the last known value, never 0. */
export function useLiveApy(): {
  tags: Record<string, ApyTag & { lastKnown?: boolean }>;
  kaminoBorrow: (KaminoBorrowApy & { lastKnown?: boolean }) | null;
  shifter: { markets: ShifterMarket[]; lastKnown: boolean; at: number };
  loading: boolean;
} {
  const q = useQuery({
    queryKey: ['phase1-live-apy'],
    staleTime: 30 * 60 * 1000,
    retry: 1,
    queryFn: async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20000);
      try {
        const res = await fetch('https://yields.llama.fi/pools', { signal: ctrl.signal });
        if (!res.ok) throw new Error('DefiLlama nedostupné');
        const j = (await res.json()) as { data?: LlamaYieldRow[] };
        const pools = j.data ?? [];
        const borrowRows = await fetchBorrowRows(ctrl.signal);
        const kamino = pickKaminoUsdcBorrowApy(pools, borrowRows);
        // Phase 7 Loan Shifter: same /pools payload joined with the free /lendBorrow rows (no extra 10 MB fetch)
        const shifterMarkets = buildShifterMarkets(pools as LlamaPoolLite[], borrowRows as LlamaLendBorrowLite[]);
        return { tags: pickApyTags(pools), kamino, shifterMarkets };
      } finally {
        clearTimeout(t);
      }
    },
  });
  useEffect(() => {
    if (q.data?.shifterMarkets && q.data.shifterMarkets.length > 0) {
      try {
        localStorage.setItem(LS_SHIFTER, JSON.stringify({ at: Date.now(), markets: q.data.shifterMarkets }));
      } catch {
        // ignore
      }
    }
    if (q.data?.kamino) {
      try {
        localStorage.setItem(LS_KAMINO, JSON.stringify(q.data.kamino));
      } catch {
        // ignore
      }
    }
    if (q.data && Object.keys(q.data.tags).length > 0) {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify({ ...readLast(), ...q.data.tags }));
      } catch {
        // ignore
      }
    }
  }, [q.data]);
  const tags = useMemo(() => {
    const last = readLast();
    const out: Record<string, ApyTag & { lastKnown?: boolean }> = {};
    for (const [k, v] of Object.entries(last)) out[k] = { ...v, lastKnown: true };
    for (const [k, v] of Object.entries(q.data?.tags ?? {})) out[k] = v;
    return out;
  }, [q.data]);
  const kaminoBorrow = useMemo(() => {
    if (q.data?.kamino) return q.data.kamino;
    const last = readKamino();
    return last ? { ...last, lastKnown: true } : null;
  }, [q.data]);
  const shifter = useMemo(() => {
    if (q.data?.shifterMarkets && q.data.shifterMarkets.length > 0) return { markets: q.data.shifterMarkets, lastKnown: false, at: q.dataUpdatedAt };
    const last = readShifter();
    return last ? { markets: last.markets, lastKnown: true, at: last.at } : { markets: [] as ShifterMarket[], lastKnown: false, at: 0 };
  }, [q.data, q.dataUpdatedAt]);
  return { tags, kaminoBorrow, shifter, loading: q.isLoading };
}
