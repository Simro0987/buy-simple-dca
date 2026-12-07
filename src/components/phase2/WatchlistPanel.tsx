import { useState } from 'react';
import { ChevronDown, ChevronUp, Eye, RefreshCw } from 'lucide-react';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';
import { getNetwork } from '@/engines/curatorEngine';
import { USDC } from '@/engines/curatorEngine';
import { RoutesPanel } from './RoutesPanel';
import type { usePhase2 } from './usePhase2';

const fmtPx = (v: number) => (v >= 1 ? fmtUsd(v, 2) : `$${Number(v.toPrecision(3))}`);

const STATUS_TONE: Record<string, string> = {
  PROMOTED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  WAIT_CAPITAL: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  QUIET_MODE: 'bg-zinc-500/12 text-zinc-300 border-zinc-500/28',
  NO_SLOT: 'bg-zinc-500/12 text-zinc-300 border-zinc-500/28',
};

/** Collapsible auto-watchlist ("Čaká na cenu") with promotion status + non-KYC routes. */
export function WatchlistPanel({ p2 }: { p2: ReturnType<typeof usePhase2> }) {
  const [open, setOpen] = useState(false);
  const near = p2.watch.filter((w) => w.stage === 'NEAR_ENTRY').length;
  return (
    <section data-testid="watchlist-panel" className="obsidian-card p-3.5 space-y-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5 min-w-0">
          <Eye className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="truncate">Watchlist · Čaká na cenu ({p2.watch.length})</span>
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
          {p2.watch.length === 0 && !p2.scanning && <p className="text-[11px] text-zinc-500">Zatiaľ žiadny kandidát nesplnil skóre ≥ 60, bezpečnosť a likviditu ≥ $250k.</p>}
          {p2.watch.map((w) => {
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
                  {w.roleSk} · cena {fmtPx(w.priceUsd)} · vstup {fmtPx(w.entryPriceUsd)} · {w.stage === 'NEAR_ENTRY' ? 'v zóne' : `+${fmtPct(w.distanceToEntryPct, 1)} nad vstupom`}
                </p>
                <p className="text-[10px] text-zinc-500 break-words">
                  {w.noteSk} · MoS {fmtPct(w.marginOfSafetyPct, 1)} · {w.security.source} ✓
                </p>
                {w.stage === 'NEAR_ENTRY' && pr && (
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
