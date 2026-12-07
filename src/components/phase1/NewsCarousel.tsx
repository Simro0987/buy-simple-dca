import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Newspaper, RefreshCw } from 'lucide-react';
import { formatRelativeTimeSk, sortByImportanceAndDate, type NewsRadarResponse } from '@/lib/newsRadar';

interface Props {
  newsRadar: NewsRadarResponse | null;
  loading: boolean;
  onRefresh: () => Promise<unknown>;
}

/** Compact Správy & Makro Radar carousel (< 1/5 >) with a HIGH IMPACT tag. */
export function NewsCarousel({ newsRadar, loading, onRefresh }: Props) {
  const items = useMemo(() => sortByImportanceAndDate(newsRadar?.items ?? []).slice(0, 5), [newsRadar?.items]);
  const [idx, setIdx] = useState(0);
  const n = items.length;
  const cur = n > 0 ? items[Math.min(idx, n - 1)] : null;
  const highImpact = cur ? cur.importance === 'KĽÚČOVÉ' || (cur.isMacro && cur.importanceRank >= 2) : false;

  return (
    <section data-testid="news-carousel" className="obsidian-card p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5 min-w-0">
          <Newspaper className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="truncate">Správy &amp; Makro Radar</span>
        </h2>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label="Predchádzajúca správa"
            disabled={n === 0}
            onClick={() => setIdx((i) => (i - 1 + n) % n)}
            className="p-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-zinc-300 disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] text-zinc-400 data-value w-9 text-center">
            {n > 0 ? `${Math.min(idx, n - 1) + 1}/${n}` : '0/0'}
          </span>
          <button
            type="button"
            aria-label="Ďalšia správa"
            disabled={n === 0}
            onClick={() => setIdx((i) => (i + 1) % n)}
            className="p-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-zinc-300 disabled:opacity-40"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Obnoviť správy"
            onClick={() => void onRefresh()}
            className="p-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-zinc-300"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
      {cur ? (
        <a href={cur.url} target="_blank" rel="noopener noreferrer nofollow" className="block rounded-xl bg-[#111620] border border-white/[0.06] p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            {highImpact && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/18 text-rose-300 border border-rose-500/35">
                HIGH IMPACT
              </span>
            )}
            {cur.isMacro && (
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-300 border border-amber-500/30">MAKRO</span>
            )}
            <span className="text-[10px] text-zinc-500 truncate">
              {cur.source} · {formatRelativeTimeSk(cur.publishedAt)}
            </span>
          </div>
          <p className="text-xs text-zinc-100 leading-snug line-clamp-3">{cur.title}</p>
          <span className="inline-flex items-center gap-1 text-[10px] text-sky-300">
            Otvoriť <ExternalLink className="w-3 h-3" />
          </span>
        </a>
      ) : (
        <p className="text-[11px] text-zinc-500">{loading ? 'Načítavam správy…' : 'Žiadne správy — skús obnoviť.'}</p>
      )}
    </section>
  );
}
