import { Phase9TodayExtras } from '@/components/phase9/Phase9TodayExtras';
import { AlertTriangle, CalendarClock, Droplets, Target, Timer } from 'lucide-react';
import { CopyPill } from '@/components/advisor/TerminalPrimitives';
import { LOSS_LOCK_BADGE_SK } from '@/lib/phase6/profitDrip';
import type { Advisor } from './usePhase1';
import type { usePhase1 } from './usePhase1';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';
import { buildTodayVerdict } from '@/lib/phase1/today';
import { DualEngineCard } from '@/components/phase8/DualEngineCard';
import type { usePhase8 } from '@/components/phase8/usePhase8';

const TONE: Record<string, string> = {
  red: 'border-rose-500/45 bg-rose-500/10',
  amber: 'border-amber-500/35 bg-amber-500/[0.07]',
  emerald: 'border-emerald-500/35 bg-emerald-500/[0.07]',
  sky: 'border-sky-400/30 bg-sky-400/[0.06]',
};

export function TodayBox({ advisor, p1, p8 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1>; p8?: ReturnType<typeof usePhase8> }) {
  const today = p8
    ? buildTodayVerdict({
        gateOpen: p1.gate.open,
        gateEvaluated: p1.gate.evaluated,
        sBtc: advisor.cycle.sBtc,
        zoneTitleSk: advisor.cycle.zone.titleSk,
        weeklyBudgetUsd: advisor.execution.effectiveDeployUsd,
        cryptoBudgetUsd: p8.engine.cryptoUsd,
        mstrxReasonSk: advisor.scoring.mstrx?.reasonSk ?? null,
        smartTimingWait: !p1.smartTiming.nyseOpen,
        nearLiquidation: p1.nearLiq.length > 0,
        borrowBrake: p1.borrowBrake,
        rotationsCount: advisor.portfolio.rotationTriggers.filter((t) => t.severity === 'ACTION').length,
        btcOnly: advisor.btcOnly,
      })
    : p1.today;
  const { smartTiming, nearLiq, buyTimer, profitDrip } = p1;
  const timerTone =
    buyTimer.state === 'BUY_NOW'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
      : buyTimer.state === 'MONDAY_OK'
        ? 'border-sky-400/30 bg-sky-400/[0.06] text-sky-100'
        : buyTimer.state === 'DELAY'
          ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
          : 'border-rose-500/45 bg-rose-500/10 text-rose-100';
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
        {p8 && <DualEngineCard p8={p8} />}
        <div data-testid="buy-timer" className={`rounded-xl border px-2.5 py-2 space-y-0.5 ${timerTone}`}>
          <p data-testid="buy-timer-state" className="text-xs font-bold leading-snug flex items-start gap-1.5">
            <Timer className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {buyTimer.headlineSk}
          </p>
          {buyTimer.reasonsSk.map((r) => (
            <p key={r} className="text-[10px] leading-snug opacity-90 data-value break-words">
              {r}
            </p>
          ))}
        </div>
        {advisor.carryUsd > 0 && (
          <p className="text-[11px] text-amber-200">+ {fmtUsd(advisor.carryUsd, 2)} prenesené z nenaplnených limitov.</p>
        )}
      </section>

      {profitDrip.active && (
        <section data-testid="profit-drip" className="rounded-2xl border border-orange-500/35 bg-orange-500/[0.07] p-3 space-y-1.5">
          <p className="text-[10px] font-bold tracking-wider text-orange-200 flex items-center gap-1.5">
            <Droplets className="w-3.5 h-3.5" /> KVAPKANIE ZISKOV · {profitDrip.pct.toFixed(1)} % / týždeň
          </p>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-white data-value">Tento týždeň: {fmtUsd(profitDrip.totalUsd, 2)}</p>
            <CopyPill valueToCopy={profitDrip.totalUsd.toFixed(2)} label="Kopírovať USD" className="shrink-0" />
          </div>
          {profitDrip.totalUsd > 0 ? (
            <ol className="text-[11px] text-zinc-200 space-y-0.5 data-value">
              {profitDrip.unwindUsd > 0 && <li>1) Unwind DeFi páky: splať {fmtUsd(profitDrip.unwindUsd, 2)} USDC</li>}
              {profitDrip.toVault.length > 0 && (
                <li>
                  {profitDrip.unwindUsd > 0 ? '2)' : '1)'} Do 80/20 Trezoru: {profitDrip.toVault.map((v) => `${v.symbol} ${fmtUsd(v.usd, 2)}`).join(' · ')}
                </li>
              )}
              <li className="text-zinc-400">Zdroj: {profitDrip.sources.map((s) => `${s.symbol} ${fmtUsd(s.dripUsd, 2)} (PnL +${s.pnlPct.toFixed(1)} %)`).join(' · ')}</li>
            </ol>
          ) : (
            <p className="text-[11px] text-zinc-400">Žiadny altcoin nespĺňa PnL ≥ +10 % a prebytok &gt; $25.</p>
          )}
          {profitDrip.lossLocked.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {profitDrip.lossLocked.map((l) => (
                <span key={l.symbol} className="text-[10px] px-1.5 py-0.5 rounded border bg-orange-500/15 text-orange-300 border-orange-500/40">
                  {l.symbol} {l.pnlPct.toFixed(1)} % · {LOSS_LOCK_BADGE_SK}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <Phase9TodayExtras advisor={advisor} p1={p1} />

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
