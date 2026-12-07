import { ArrowRightLeft, ShieldCheck, Snowflake, Flame } from 'lucide-react';
import { CopyPill } from '@/components/advisor/TerminalPrimitives';
import { fmtUsd } from '@/lib/phase1/format';
import { CUSTODY_LIMITS } from '@/lib/phase8/custody';
import type { usePhase8 } from './usePhase8';

const q = (v: number) => (v >= 1 ? v.toFixed(4) : v.toFixed(6));

/** Phase 8 — Unified Portfolio: ETF look-through exposure + Cold vs Hot split, class limits and Gas Guard moves. */
export function CustodyExposureCard({ p8 }: { p8: ReturnType<typeof usePhase8> }) {
  const { exposure, custody } = p8;
  const tot = custody.coldUsd + custody.hotUsd;
  const pct = (x: number) => (tot > 0 ? (x / tot) * 100 : 0);
  return (
    <section data-testid="custody-card" className="obsidian-card p-3.5 space-y-2.5">
      <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-emerald-300" /> Expozícia & úschova
      </h2>

      <div data-testid="etf-exposure" className="space-y-1">
        <p className="text-[11px] text-zinc-100 data-value break-words">{exposure.lineSk ?? 'Reálna expozícia s ETF: — (žiadne akcie / ETF)'}</p>
        {exposure.list.slice(0, 3).map((x) => (
          <p key={x.company} className="text-[10px] text-zinc-400 data-value break-words">
            {x.company}: {fmtUsd(x.effectiveUsd, 0)} (priamo {fmtUsd(x.directUsd, 0)} + cez ETF {fmtUsd(x.viaEtfUsd, 0)}) · strop {fmtUsd(exposure.capUsd, 0)}
          </p>
        ))}
        <p className="text-[9px] text-zinc-600">Strop 1 firmy: ≤ 15 % akcií a ≤ 5 % portfólia · váhy ETF Top 10 {exposure.etfAsOf ? `(${exposure.etfAsOf.slice(0, 10)})` : '—'}</p>
      </div>

      <div data-testid="cold-hot" className="space-y-1.5">
        {tot > 0 ? (
          <>
            <div className="h-2 rounded-full bg-[#111620] overflow-hidden flex">
              <div style={{ width: `${pct(custody.coldUsd)}%` }} className="h-full bg-sky-400" />
              <div style={{ width: `${pct(custody.hotUsd)}%` }} className="h-full bg-orange-400" />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] data-value">
              <span className="text-sky-200 inline-flex items-center gap-1">
                <Snowflake className="w-3 h-3" /> Cold {fmtUsd(custody.coldUsd, 0)} · {pct(custody.coldUsd).toFixed(1)} %
              </span>
              <span className="text-orange-200 inline-flex items-center gap-1">
                <Flame className="w-3 h-3" /> Hot/DeFi {fmtUsd(custody.hotUsd, 0)} · {pct(custody.hotUsd).toFixed(1)} %
              </span>
            </div>
            <ul className="space-y-0.5">
              {custody.perAsset.map((a) => (
                <li key={a.symbol} className="text-[10px] text-zinc-400 data-value flex justify-between gap-2">
                  <span>{a.symbol}</span>
                  <span className="whitespace-nowrap">Cold {a.coldPct.toFixed(0)} % · Hot/DeFi {a.hotDefiPct.toFixed(0)} %</span>
                </li>
              ))}
            </ul>
            {custody.classes
              .filter((c) => c.breaches.length > 0)
              .map((c) => (
                <p key={c.cls} className="text-[10px] text-amber-300 break-words">
                  {CUSTODY_LIMITS[c.cls].labelSk}: {c.breaches.join(' · ')}
                </p>
              ))}
          </>
        ) : (
          <p className="text-[11px] text-zinc-400">Cold/Hot rozdelenie sa zobrazí po synchronizácii peňaženiek (Nastavenia → Peňaženky, štítok Cold/Hot).</p>
        )}
      </div>

      {custody.cards.map((c) => (
        <div key={c.symbol} data-testid="custody-move" className="rounded-lg bg-white/[0.03] border border-orange-400/30 px-2 py-1.5 space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-white data-value inline-flex items-center gap-1 min-w-0 break-words">
              <ArrowRightLeft className="w-3 h-3 shrink-0" /> Presuň {q(c.qty)} {c.symbol} ({fmtUsd(c.usd, 2)})
            </span>
            <CopyPill valueToCopy={q(c.qty)} label="Kopírovať ks" className="shrink-0" />
          </div>
          <p className="text-[10px] text-zinc-300 break-words">
            {c.fromSk} → {c.toSk} · poplatok ~{fmtUsd(c.feeUsd, 2)} ({c.feePct.toFixed(2)} %)
          </p>
          <p className="text-[10px] text-zinc-500 break-words">{c.reasonSk}</p>
        </div>
      ))}
      {custody.blockedSk.map((b) => (
        <p key={b} className="text-[10px] text-zinc-500 break-words">Gas Guard: {b}</p>
      ))}
    </section>
  );
}
