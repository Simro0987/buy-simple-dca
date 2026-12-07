import { AlertTriangle, CalendarClock, Target } from 'lucide-react';
import type { Advisor } from './usePhase1';
import type { usePhase1 } from './usePhase1';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';

const TONE: Record<string, string> = {
  red: 'border-rose-500/45 bg-rose-500/10',
  amber: 'border-amber-500/35 bg-amber-500/[0.07]',
  emerald: 'border-emerald-500/35 bg-emerald-500/[0.07]',
  sky: 'border-sky-400/30 bg-sky-400/[0.06]',
};

export function TodayBox({ advisor, p1 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1> }) {
  const { today, smartTiming, nearLiq } = p1;
  return (
    <div className="space-y-2.5">
      {nearLiq.length > 0 && (
        <div data-testid="liq-alert" className="rounded-2xl border border-rose-500/60 bg-rose-600/20 p-3 text-xs text-rose-100 space-y-1">
          <p className="font-bold text-rose-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> KRITICKÉ: cena do 15 % od likvidácie
          </p>
          {nearLiq.map((b) => (
            <p key={b.spec.key}>
              • {b.spec.key}: likvidácia {fmtUsd(b.liqPriceUsd)} · vzdialenosť {fmtPct(b.distanceToLiqPct, 1)} — {b.commandSk}
            </p>
          ))}
        </div>
      )}

      <section data-testid="today-box" className={`rounded-2xl border p-3.5 space-y-2 ${TONE[today.tone]}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10px] font-bold tracking-wider text-zinc-300 flex items-center gap-1.5">
            <Target className="w-3.5 h-3.5 text-emerald-300" /> ČO ROBIŤ DNES
          </p>
          <div role="group" aria-label="Režim plánu" className="inline-flex rounded-lg bg-black/30 border border-white/[0.1] p-0.5 shrink-0">
            {(
              [
                [false, 'ALL'],
                [true, 'BTC ONLY'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={advisor.btcOnly === v}
                onClick={() => advisor.setBtcOnly(v)}
                className={`px-2 py-1 rounded-md text-[10px] font-semibold ${
                  advisor.btcOnly === v ? 'bg-emerald-500 text-[#05080A]' : 'text-zinc-400'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="text-sm font-semibold text-white leading-snug">{today.verdictSk}</p>
        <ul className="space-y-0.5">
          {today.whySk.map((w) => (
            <li key={w} className="text-[11px] text-zinc-300 leading-snug">
              • {w}
            </li>
          ))}
        </ul>
        {advisor.carryUsd > 0 && (
          <p className="text-[11px] text-amber-200">+ {fmtUsd(advisor.carryUsd, 2)} prenesené z nenaplnených limitov.</p>
        )}
      </section>

      <div
        data-testid="smart-timing"
        className={`rounded-xl border px-3 py-2 text-[11px] flex items-start gap-2 ${
          smartTiming.nyseOpen ? 'border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-200' : 'border-amber-500/30 bg-amber-500/[0.06] text-amber-200'
        }`}
      >
        <CalendarClock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          <strong>Smart Timing:</strong> {smartTiming.messageSk}
        </span>
      </div>
    </div>
  );
}
