import { useState } from 'react';
import { ChevronDown, ChevronUp, Eye, RefreshCw } from 'lucide-react';
import { fmtPct, fmtSmallPriceUsd, fmtUsd } from '@/lib/phase1/format';
import { getNetwork } from '@/engines/curatorEngine';
import { USDC } from '@/engines/curatorEngine';
import { RoutesPanel } from './RoutesPanel';
import type { usePhase2 } from './usePhase2';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { cryptoWatchInZone } from '@/lib/phase85/rwaWatch';

const fmtPx = (v: number) => fmtSmallPriceUsd(v);

const STATUS_TONE: Record<string, string> = {
  PROMOTED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  WAIT_CAPITAL: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  QUIET_MODE: 'bg-zinc-500/12 text-zinc-300 border-zinc-500/28',
  NO_SLOT: 'bg-zinc-500/12 text-zinc-300 border-zinc-500/28',
};

/** Collapsible auto-watchlist ("Čaká na cenu") with promotion status + non-KYC routes. */
export function WatchlistPanel({ p2, p8 }: { p2: ReturnType<typeof usePhase2>; p8?: ReturnType<typeof usePhase8> }) {
  const [open, setOpen] = useState(false);
  // Phase 8.5: RWA rows come from the same universe / ranking / MoS / "kupuj pod" as the RWA engine
  const rwaRows = p8?.rwaWatch ?? [];
  const useRwa = !!p8 && rwaRows.length > 0;
  const cryptoWatch = useRwa ? p2.watch.filter((w) => !(/x$/.test(w.symbol) || w.symbol === 'bCSPX')) : p2.watch;
  const near = cryptoWatch.filter((w) => cryptoWatchInZone(w)).length + (useRwa ? rwaRows.filter((r) => r.inZone).length : 0);
  const count = cryptoWatch.length + (useRwa ? rwaRows.length : 0);
  return (
    <section data-testid="watchlist-panel" className="obsidian-card p-3.5 space-y-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5 min-w-0">
          <Eye className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="truncate">Watchlist · Čaká na cenu ({count})</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {near > 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/28">{near} v zóne</span>}
          {open ? <ChevronUp className="w-4 h-4 text-zinc-400" /> : <ChevronDown className="w-4 h-4 text-zinc-400" />}
        </span>
      </button>
      {open && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
            <span className="truncate">
              {p2.scanning ? 'Skenujem (DefiLlama · CoinGecko · Jupiter · GoPlus/RugCheck)…' : p2.scannedAt ? `Sken ${new Date(p2.scannedAt).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })}` : p2.lastKnown ? 'Posledný známy sken' : 'Bez skenu'}
            </span>
            <button type="button" onClick={p2.rescan} disabled={p2.scanning} className="inline-flex items-center gap-1 text-zinc-300 disabled:opacity-40">
              <RefreshCw className={`w-3 h-3 ${p2.scanning ? 'animate-spin' : ''}`} /> Skenovať
            </button>
          </div>
          {count === 0 && !p2.scanning && <p className="text-[11px] text-zinc-500">Zatiaľ žiadny kandidát nesplnil skóre ≥ 60, bezpečnosť a likviditu ≥ $250k.</p>}
          {useRwa && rwaRows.map((r) => (
            <div key={`rwa-${r.symbol}`} data-testid="watch-rwa-row" className="rounded-xl bg-[#111620] border border-white/[0.07] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white truncate">
                  {r.symbol} <span className="text-[10px] font-normal text-zinc-500">· {getNetwork(r.network as never)?.labelSk ?? r.network}</span>
                </p>
                <p className="text-[11px] text-zinc-300 data-value shrink-0">Skóre {Math.round(r.score)}</p>
              </div>
              <p className="text-[10px] text-zinc-400 break-words">
                RWA · cena {r.priceUsd === null ? '—' : fmtPx(r.priceUsd)} · kupuj pod {r.entryPriceUsd === null ? '—' : fmtPx(r.entryPriceUsd)} ·{' '}
                {r.entryPriceUsd === null ? 'bez limitu (chýbajú fundamenty)' : r.inZone ? 'v zóne' : `+${fmtPct(Math.max(0, r.aboveLimitPct ?? 0), 1)} nad limitom`}
              </p>
              <p className="text-[10px] text-zinc-500 break-words">
                {r.noteSk} · {r.sourceSk}
              </p>
            </div>
          ))}
          {cryptoWatch.map((w) => {
            const pr = p2.promotions.find((x) => x.id === w.id);
            const usdc = USDC[w.network];
            return (
              <div key={w.id} className="rounded-xl bg-[#111620] border border-white/[0.07] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white truncate">
                    {w.symbol} <span className="text-[10px] font-normal text-zinc-500">· {getNetwork(w.network)?.labelSk ?? w.network}</span>
                  </p>
                  <p className="text-[11px] text-zinc-300 data-value shrink-0">Skóre {w.score}</p>
                </div>
                <p className="text-[10px] text-zinc-400 break-words">
                  {w.roleSk} · cena {fmtPx(w.priceUsd)} · kupuj pod {fmtPx(w.entryPriceUsd)} · {cryptoWatchInZone(w) ? 'v zóne' : `+${fmtPct(Math.max(0, w.distanceToEntryPct), 1)} nad limitom`}
                </p>
                <p className="text-[10px] text-zinc-500 break-words">
                  {w.noteSk} · MoS {fmtPct(w.marginOfSafetyPct, 1, true)} · {w.security.source} ✓
                </p>
                {cryptoWatchInZone(w) && pr && (
                  <span className={`inline-block text-[10px] px-1.5 py-0.5 rounded border ${STATUS_TONE[pr.status]}`}>
                    {pr.labelSk}
                    {pr.amountUsd > 0 ? ` · ${fmtUsd(pr.amountUsd, 0)}` : ''}
                  </span>
                )}
                {pr?.status === 'PROMOTED' && w.address && usdc && (
                  <RoutesPanel target={{ network: w.network, outAddress: w.address }} inUsd={pr.amountUsd} usedNetworks={p2.usedNetworks} />
                )}
              </div>
            );
          })}
          {p2.lastRemoved.length > 0 && (
            <p className="text-[10px] text-zinc-500 break-words">Automaticky odstránené: {p2.lastRemoved.map((r) => `${r.symbol} (${r.reasonSk})`).join(' · ')}</p>
          )}
        </div>
      )}
    </section>
  );
}
