import { ArrowRightLeft, PackagePlus } from 'lucide-react';
import { toast } from 'sonner';
import { ASSET_ROUTE_TOKENS, USDC, getNetwork, type NetworkId } from '@/engines/curatorEngine';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';
import { RoutesPanel } from './RoutesPanel';
import type { usePhase2 } from './usePhase2';

const fmtPx = (v: number) => (v >= 1 ? fmtUsd(v, 2) : `$${Number(v.toPrecision(3))}`);

/** Auto-Sync positions + "Návrhy na odobratie / presun" (mandatory confirmation, never silent). */
export function RemovalPanel({ p2 }: { p2: ReturnType<typeof usePhase2> }) {
  if (p2.positions.length === 0 && p2.removalSuggestions.length === 0) return null;
  return (
    <>
      {p2.positions.length > 0 && (
        <section data-testid="dynamic-positions" className="obsidian-card p-3.5 space-y-1.5">
          <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
            <PackagePlus className="w-3.5 h-3.5 text-emerald-300" /> Nové pozície (Auto-Sync z Watchlistu)
          </h2>
          {p2.positions.map((p) => {
            const pnl = p.wacbUsd > 0 ? (p.lastPriceUsd / p.wacbUsd - 1) * 100 : null;
            return (
              <div key={p.id} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-zinc-200 truncate">
                  {p.symbol} <span className="text-zinc-500">· {p.roleSk} · strop {fmtPct(p.capPct, 1)}</span>
                </span>
                <span className="data-value text-zinc-300 shrink-0">
                  {fmtUsd(p.quantity * p.lastPriceUsd, 2)} · WACB {fmtPx(p.wacbUsd)}
                  {pnl !== null && <span className={pnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}> {fmtPct(pnl, 1, true)}</span>}
                </span>
              </div>
            );
          })}
        </section>
      )}
      {p2.removalSuggestions.length > 0 && (
        <section data-testid="removal-panel" className="obsidian-card p-3.5 space-y-2">
          <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
            <ArrowRightLeft className="w-3.5 h-3.5 text-amber-300" /> Návrhy na odobratie / presun
          </h2>
          {p2.removalSuggestions.map((s) => {
            const p = p2.positions.find((x) => x.id === s.id);
            const core = s.kind === 'CORE_ALT' ? ASSET_ROUTE_TOKENS[s.symbol] : undefined;
            const network: NetworkId | undefined = p?.network ?? core?.network;
            const sellAddr = p?.address ?? (core && core.network !== 'HYPERLIQUID' ? core.address : null);
            const held = s.kind === 'CORE_ALT' ? p2.heldAltValue(s.symbol) : p ? { qty: p.quantity, usd: p.quantity * p.lastPriceUsd } : null;
            const confirmed = p2.confirmations.some((c) => c.id === s.id);
            const usdc = network ? USDC[network] : undefined;
            return (
              <div key={s.id} className="rounded-xl bg-[#111620] border border-amber-500/25 p-2.5 space-y-1.5">
                <p className="text-xs text-white font-semibold">
                  {s.symbol} → {s.targetSk}
                </p>
                <p className="text-[10px] text-zinc-400 break-words">
                  {s.reasonSk} · {network ? getNetwork(network)?.labelSk : '—'} · PnL {s.pnlPct === null ? '—' : fmtPct(s.pnlPct, 1, true)}
                </p>
                {s.realizesLoss && (
                  <p data-testid="loss-warning" className="text-[10px] rounded-lg px-2 py-1 bg-rose-500/10 border border-rose-500/30 text-rose-200">
                    Pozor: presun teraz realizuje stratu {s.pnlPct === null ? '' : fmtPct(s.pnlPct, 1, true)} — iba po tvojom potvrdení.
                  </p>
                )}
                {network && sellAddr && usdc && held && held.qty > 0 && (
                  <RoutesPanel
                    labelSk={`Trasa ${s.symbol} → USDC → ${s.targetSk}`}
                    target={{ network, outAddress: usdc.address, outDecimals: usdc.decimals, sell: { address: sellAddr, decimals: core?.decimals, units: held.qty, symbol: s.symbol } }}
                    inUsd={held.usd}
                    usedNetworks={p2.usedNetworks}
                  />
                )}
                {confirmed ? (
                  <p className="text-[10px] text-amber-200">
                    {s.kind === 'CORE_ALT' ? 'Potvrdené a zapísané v Denníku · presun urobíš sám v peňaženke.' : 'Potvrdené · odoberie sa až keď Auto-Sync uvidí zostatok < $1.'}
                  </p>
                ) : (
                  <button
                    type="button"
                    data-testid="confirm-removal"
                    onClick={async () => {
                      if (!window.confirm(`Potvrdiť presun ${s.symbol} → ${s.targetSk}?${s.realizesLoss ? ' POZOR: realizuje stratu.' : ''} Nič sa neodošle — presun urobíš sám v peňaženke.`)) return;
                      await p2.confirmRemoval(s.id);
                      toast.success(`${s.symbol}: presun potvrdený a zapísaný do Denníka`);
                    }}
                    className="w-full rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-medium py-1.5"
                  >
                    Potvrdiť presun a odobrať
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
