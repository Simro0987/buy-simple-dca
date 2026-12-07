import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Newspaper, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  filterNewsByCategory,
  formatRelativeTimeSk,
  type NewsRadarCategory,
  type NewsRadarResponse,
} from '@/lib/newsRadar';
import type { HeadlineImportanceTier } from '@/lib/briefingSanitizer';

interface Props {
  newsRadar: NewsRadarResponse | null;
  loading: boolean;
  onRefresh: () => Promise<unknown>;
}

const FILTER_PILLS: ReadonlyArray<{ id: NewsRadarCategory; label: string }> = [
  { id: 'TOP', label: 'Najdôležitejšie' },
  { id: 'ALL', label: 'Všetko' },
  { id: 'BTC_MACRO', label: 'BTC & Makro' },
  { id: 'ARBITRUM_DEFI', label: 'Arbitrum & DeFi' },
  { id: 'SOLANA_RWA', label: 'Solana & RWA' },
];

const IMPORTANCE_BADGE_CLASSES: Record<HeadlineImportanceTier, string> = {
  KĽÚČOVÉ: 'bg-amber-500/18 text-amber-300 border-amber-500/35',
  DÔLEŽITÉ: 'bg-emerald-500/14 text-emerald-300 border-emerald-500/30',
  INFO: 'bg-white/[0.05] text-zinc-400 border-white/[0.09]',
};

export function NewsRadarCard({ newsRadar, loading, onRefresh }: Props) {
  const [open, setOpen] = useState(true);
  const [category, setCategory] = useState<NewsRadarCategory>('TOP');
  const [userPickedCategory, setUserPickedCategory] = useState(false);

  const items = useMemo(() => newsRadar?.items ?? [], [newsRadar?.items]);

  const hasImportantHeadlines = useMemo(
    () => items.some((i) => i.importance === 'KĽÚČOVÉ' || i.importance === 'DÔLEŽITÉ'),
    [items],
  );

  // Default to "Najdôležitejšie" when KĽÚČOVÉ/DÔLEŽITÉ headlines exist, else fall back cleanly to "Všetko"
  useEffect(() => {
    if (userPickedCategory) return;
    if (items.length === 0) return;
    setCategory(hasImportantHeadlines ? 'TOP' : 'ALL');
  }, [items.length, hasImportantHeadlines, userPickedCategory]);

  const visibleItems = useMemo(
    () => filterNewsByCategory(items, category, 10),
    [items, category],
  );

  const keyCount = useMemo(
    () => items.filter((i) => i.importance === 'KĽÚČOVÉ').length,
    [items],
  );

  const handleSelectCategory = (next: NewsRadarCategory) => {
    setUserPickedCategory(true);
    setCategory(next);
  };

  return (
    <section
      data-testid="news-radar-card"
      className="obsidian-card overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left"
        >
          <Newspaper className="w-4 h-4 text-sky-400 shrink-0" />
          <h2
            data-testid="news-radar-title"
            className="text-sm font-semibold text-zinc-100 whitespace-nowrap"
          >
            Správy &amp; Makro Radar
          </h2>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {keyCount > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <ShieldAlert className="w-3 h-3" />
              {keyCount} KĽÚČOVÉ
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            aria-label="Obnoviť správy"
            className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? 'Zbaliť správy' : 'Rozbaliť správy'}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-zinc-400"
          >
            {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-white/[0.06] space-y-3">
          {/* Category Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5" data-testid="news-radar-filters">
            {FILTER_PILLS.map((pill) => {
              const active = category === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => handleSelectCategory(pill.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-white/[0.04] text-zinc-400 border-white/[0.07] hover:text-zinc-200 hover:bg-white/[0.07]'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {/* Headlines List */}
          {loading && visibleItems.length === 0 ? (
            <div className="obsidian-tile p-4 text-xs text-zinc-400 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400" />
              <span>Načítavam živé multi-source RSS správy…</span>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="obsidian-tile p-4 text-xs text-zinc-400">
              Pre zvolenú kategóriu zatiaľ nie sú k dispozícii žiadne nové titulky. Klikni na obnovenie alebo prepni na „Všetko“.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2" data-testid="news-radar-list">
              {visibleItems.map((item) => (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="news-radar-item"
                  className="group obsidian-tile p-3 flex flex-col justify-between gap-2 hover:border-emerald-500/30 hover:bg-white/[0.04] transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-zinc-100 group-hover:text-emerald-300 leading-snug line-clamp-2 break-words transition-colors">
                      {item.title}
                    </p>
                    <ExternalLink className="w-3.5 h-3.5 text-zinc-500 group-hover:text-emerald-400 shrink-0 mt-0.5 transition-colors" />
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        data-testid="news-importance-badge"
                        className={`text-[9px] font-bold tracking-wider px-1.5 py-0.5 rounded-full border ${IMPORTANCE_BADGE_CLASSES[item.importance]}`}
                      >
                        {item.importance}
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-300">
                        {item.source}
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500 data-value">
                      {formatRelativeTimeSk(item.publishedAt)}
                    </span>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
