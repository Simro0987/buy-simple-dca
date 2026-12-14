// Phase 9 — macro feed (public/data/macro-feed.json written by the weekday GitHub Action), read from raw GitHub
// with the bundled copy as fallback (same pattern as the Phase 8 data files).
import { useQuery } from '@tanstack/react-query';
import { fetchDataFile } from '@/hooks/usePhase8Data';
import type { MacroFeedFile } from '@/lib/phase9/trezor';

export function useMacroFeed() {
  const q = useQuery({
    queryKey: ['phase9-macro-feed'],
    queryFn: () => fetchDataFile<MacroFeedFile>('macro-feed.json'),
    staleTime: 6 * 3600_000,
    gcTime: 12 * 3600_000,
    retry: 1,
  });
  return q.data ?? null;
}
