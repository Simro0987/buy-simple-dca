import { toast } from 'sonner';
import { Shield, Snowflake, Truck } from 'lucide-react';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';
import type { Advisor, usePhase1 } from './usePhase1';

/** Unified Portfolio (Portfólio + Trezor) Phase 1 extras. */
export function UnifiedPortfolioExtras({ advisor, p1 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1>; removedRealizedUsd?: number }) {
  const { portfolio, vault, marketCache } = advisor;
  const btcPx = marketCache?.btc_price_usd ?? 0;
  const cust = portfolio.custody;

  // Counterparty risk: Low = Cold/Native, Medium = LST / DeFi / tokenized
  const lowUsd = cust.coldStorageUsd;
  const totalUsd = portfolio.totalDcaUsd + vault.totalVaultUsd;
  const medUsd = Math.max(0, totalUsd - lowUsd);
  const lowPct = totalUsd > 0 ? (lowUsd / totalUsd) * 100 : 0;

  return (
    <div className="space-y-3">
      <section data-testid="counterparty-line" className="obsidian-card px-3.5 py-2.5 text-[11px] text-zinc-300 flex items-center gap-2">
        <Shield className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
        <span className="min-w-0">
          Riziko protistrany: <strong className="text-emerald-300">Nízke</strong> (Cold/Native) {fmtUsd(lowUsd)}
          {totalUsd > 0 ? ` · ${fmtPct(lowPct, 1)}` : ''} | <strong className="text-amber-300">Stredné</strong> (LST/DeFi){' '}
          {fmtUsd(medUsd)}
          {totalUsd > 0 ? ` · ${fmtPct(100 - lowPct, 1)}` : ''}
        </span>
      </section>

      {/* Phase 5: Vybrané zisky + Rozklad stavov moved into UnifiedPortfolioPanel (one list) */}
      <section data-testid="snowball" className="obsidian-card p-3.5 space-y-1.5">
        <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
          <Snowflake className="w-3.5 h-3.5 text-sky-300" /> All-Weather Snehová guľa
        </h2>
        <p className="text-[11px] text-zinc-300">{p1.snowball.ammoReasonSk}</p>
        {p1.snowball.stepsSk
          .filter((s) => s !== p1.snowball.ammoReasonSk)
          .map((s) => (
            <p key={s} className="text-[11px] text-zinc-400">• {s}</p>
          ))}
        <p className="text-[10px] text-zinc-500">Stabilita (SPYx, BRK.Bx) sa nikdy nepredáva do rizikových altcoinov.</p>
      </section>

      <section data-testid="batch-transfers" className="obsidian-card p-3.5 space-y-2">
        <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
          <Truck className="w-3.5 h-3.5 text-sky-300" /> Dávkové presuny
        </h2>
        {p1.batches.map((s) => (
          <div key={s.route.key} className="rounded-xl bg-[#111620] border border-white/[0.06] p-2.5 space-y-1.5">
            <p className="text-[11px] text-zinc-200">
              {s.route.fromSk} → {s.route.toSk}
            </p>
            <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden">
              <div className={`h-full ${s.ready ? 'bg-emerald-400' : 'bg-sky-500/60'}`} style={{ width: `${s.progressPct}%` }} />
            </div>
            <p className="text-[10px] text-zinc-500">
              {fmtUsd(s.availableUsd)} / od {fmtUsd(s.route.minUsd)}
              {s.route.movePct < 100 ? ` · presunúť ${s.route.movePct} %` : ''}
              {s.route.noteSk ? ` · ${s.route.noteSk}` : ''}
            </p>
            {s.ready && (
              <button
                type="button"
                onClick={async () => {
                  if (!window.confirm(`Potvrdiť, že si presun ${fmtUsd(s.moveUsd)} (${s.route.fromSk} → ${s.route.toSk}) urobil sám? Aplikácia nič neodosiela, iba zapíše do Denníka.`)) return;
                  if (s.route.key === 'WBTC_TO_BTC' && btcPx > 0) {
                    await advisor.confirmColdStorageMove(Number((s.moveUsd / btcPx).toFixed(8)));
                  }
                  await advisor.recordBatchTransfer(s.route.key, s.moveUsd, `${s.route.fromSk} → ${s.route.toSk}`);
                  toast.success('Dávkový presun zapísaný do Denníka.');
                }}
                className="w-full py-1.5 rounded-lg bg-emerald-500 text-[#05080A] text-xs font-semibold"
              >
                Potvrdiť presun {fmtUsd(s.moveUsd)}
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}

