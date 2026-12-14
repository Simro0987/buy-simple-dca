// Phase 10 — analysis fundamentals file (Action output) + live peg prices (CoinGecko USDC, DefiLlama sUSDS / USDS).
import { useQuery } from '@tanstack/react-query';
import { fetchDataFile } from '@/hooks/usePhase8Data';
import type { AnalysisFile } from '@/lib/phase10/analysis';

export function useAnalysisData() {
  const q = useQuery({ queryKey: ['phase10-analysis'], queryFn: () => fetchDataFile<AnalysisFile>('analysis-fundamentals.json'), staleTime: 6 * 3600_000, retry: 1 });
  return q.data ?? null;
}

export interface PegPrices {
  usdcUsd: number | null;
  usdsUsd: number | null;
  susdsUsd: number | null;
  at: string;
}

async function j<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url);
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

export function usePegPrices() {
  const q = useQuery({
    queryKey: ['phase10-peg'],
    queryFn: async (): Promise<PegPrices> => {
      const [cg, llama] = await Promise.all([
        j<Record<string, { usd?: number }>>('https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd'),
        j<{ coins: Record<string, { price?: number }> }>('https://coins.llama.fi/prices/current/arbitrum:0xddb46999f8891663a8f2828d25298f70416d7610,arbitrum:0x6491c05A82219b8D1479057361ff1654749b876b'),
      ]);
      const px = (k: string) => Object.entries(llama?.coins ?? {}).find(([key]) => key.toLowerCase() === k)?.[1]?.price ?? null;
      return { usdcUsd: cg?.['usd-coin']?.usd ?? null, susdsUsd: px('arbitrum:0xddb46999f8891663a8f2828d25298f70416d7610'), usdsUsd: px('arbitrum:0x6491c05a82219b8d1479057361ff1654749b876b'), at: new Date().toISOString() };
    },
    staleTime: 10 * 60_000,
    retry: 1,
  });
  return q.data ?? null;
}
