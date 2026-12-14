import { useEffect, useMemo, useState } from 'react';
import type { Advisor } from '@/components/phase1/usePhase1';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { useAnalysisData, usePegPrices } from '@/hooks/usePhase10Data';
import { buildThesisRows } from '@/lib/phase10/thesisRows';
import { THESIS_EVENT, readTheses, writeThesis, type ThesisNote } from '@/lib/phase10/semafor';
import { buildAutopilotCommand } from '@/lib/phase10/autopilot';

const Q_KEY = 'phase10_quarantine_v1';
const SUSDS_PREV_KEY = 'phase10_susds_prev_v1';

function useTheses() {
  const [t, setT] = useState<Record<string, ThesisNote>>(() => readTheses());
  useEffect(() => {
    const on = () => setT(readTheses());
    window.addEventListener(THESIS_EVENT, on);
    return () => window.removeEventListener(THESIS_EVENT, on);
  }, []);
  return t;
}

/** previous-day sUSDS price kept locally for the 1-day depeg check */
function usePrevSusds(current: number | null | undefined): number | null {
  const [prev] = useState<number | null>(() => {
    try {
      const j = JSON.parse(localStorage.getItem(SUSDS_PREV_KEY) ?? 'null');
      return j && typeof j.price === 'number' ? j.price : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!current) return;
    try {
      const j = JSON.parse(localStorage.getItem(SUSDS_PREV_KEY) ?? 'null');
      if (!j || Date.now() - Date.parse(j.at) > 20 * 3600_000) localStorage.setItem(SUSDS_PREV_KEY, JSON.stringify({ price: current, at: new Date().toISOString() }));
    } catch {
      /* ignore */
    }
  }, [current]);
  return prev;
}

export function useAutopilotLocal(advisor: Advisor, p8: ReturnType<typeof usePhase8>) {
  const analysis = useAnalysisData();
  const peg = usePegPrices();
  const prevSusds = usePrevSusds(peg?.susdsUsd);
  const rows = useMemo(() => buildThesisRows(advisor, p8, analysis, peg, prevSusds), [advisor, p8, analysis, peg, prevSusds]);
  const result = useMemo(() => {
    let qPrev: Record<string, string> = {};
    try {
      qPrev = JSON.parse(localStorage.getItem(Q_KEY) ?? '{}') ?? {};
    } catch {
      qPrev = {};
    }
    const broken = rows.filter((r) => r.semafor.broken).map((r) => r.symbol);
    const ranking = p8.rwaWatch.map((r) => r.symbol);
    const opportunities = p8.rwaWatch.filter((r) => r.inZone).map((r) => ({ symbol: r.symbol, score: r.score }));
    const criticalSk: string[] = [];
    const res = buildAutopilotCommand({
      sBtc: advisor.cycle.sBtc,
      opportunities,
      ranking,
      peg: peg ? { usdcUsd: peg.usdcUsd, usdsUsd: peg.usdsUsd, susdsUsd: peg.susdsUsd, susdsPrevUsd: prevSusds } : {},
      criticalSk,
      brokenTheses: broken,
      quarantinePrev: qPrev,
    });
    try {
      localStorage.setItem(Q_KEY, JSON.stringify(res.quarantine));
    } catch {
      /* ignore */
    }
    return res;
  }, [rows, p8.rwaWatch, advisor.cycle.sBtc, peg, prevSusds]);
  return { rows, result, peg };
}

function SemaforLine({ r }: { r: ThesisRow_S }) {
  const tone = r.level === 'RED' ? 'text-rose-300' : r.level === 'YELLOW' ? 'text-amber-300' : 'text-emerald-300';
  return (
    <p className={`text-[10px] tabular break-words ${tone}`}>
      {r.emoji} {r.labelSk} · <span className="font-mono">{r.bar}</span>
    </p>
  );
}
type ThesisRow_S = ReturnType<typeof buildThesisRows>[number]['semafor'];

/** Portfólio: per-position thesis fields + semaphore. */
export function ThesisPanel({ advisor, p8 }: { advisor: Advisor; p8: ReturnType<typeof usePhase8> }) {
  const { rows, result } = useAutopilotLocal(advisor, p8);
  const theses = useTheses();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section data-testid="thesis-panel" className="oled-card p-3 space-y-2 min-w-0">
      <h2 className="text-xs font-semibold text-zinc-100">Semafor téz</h2>
      <p data-testid="autopilot-command" className="text-sm font-semibold text-white break-words">
        {result.command}
      </p>
      {result.detailsSk.slice(0, 4).map((d) => (
        <p key={d} className="text-[10px] text-zinc-400 break-words">
          • {d}
        </p>
      ))}
      {rows.length === 0 && <p className="text-[10px] text-zinc-500">Žiadne pozície.</p>}
      {rows.map((r) => {
        const t = theses[r.symbol];
        return (
          <div key={r.symbol} className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-2 py-1.5 space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-white truncate">{r.symbol}</span>
              <button type="button" onClick={() => setOpen(open === r.symbol ? null : r.symbol)} className="text-[10px] text-sky-300 shrink-0">
                {open === r.symbol ? 'Zavrieť' : 'Téza'}
              </button>
            </div>
            <SemaforLine r={r.semafor} />
            {r.semafor.reasonsSk.length > 0 && <p className="text-[9px] text-zinc-500 break-words tabular">{r.semafor.reasonsSk.join(' · ')}</p>}
            {open !== r.symbol && (t?.whyHold || t?.changeMind) && (
              <p className="text-[10px] text-zinc-300 break-words">
                {t?.whyHold ? `Prečo držím: ${t.whyHold}` : ''} {t?.changeMind ? `· Kedy zmením názor: ${t.changeMind}` : ''}
              </p>
            )}
            {open === r.symbol && (
              <div className="space-y-1">
                <label className="block text-[10px] text-zinc-400">
                  Prečo držím
                  <input defaultValue={t?.whyHold ?? ''} maxLength={140} onBlur={(e) => writeThesis(r.symbol, { whyHold: e.target.value.trim() })} className="mt-0.5 w-full min-w-0 rounded-md bg-black/40 border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
                </label>
                <label className="block text-[10px] text-zinc-400">
                  Kedy zmením názor
                  <input defaultValue={t?.changeMind ?? ''} maxLength={140} onBlur={(e) => writeThesis(r.symbol, { changeMind: e.target.value.trim() })} className="mt-0.5 w-full min-w-0 rounded-md bg-black/40 border border-white/10 px-2 py-1 text-[11px] text-zinc-100" />
                </label>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Advisor: compact command line + semaphore summary using full local portfolio data. */
export function AdvisorThesisStrip({ advisor, p8 }: { advisor: Advisor; p8: ReturnType<typeof usePhase8> }) {
  const { rows, result } = useAutopilotLocal(advisor, p8);
  const theses = useTheses();
  return (
    <section data-testid="advisor-autopilot" className="oled-card p-3 space-y-1 min-w-0">
      <p className="text-[10px] font-bold tracking-wider text-zinc-400">7:00 AUTOPILOT · lokálne portfólio</p>
      <p className="text-sm font-semibold text-white break-words">{result.command}</p>
      {result.detailsSk.slice(0, 3).map((d) => (
        <p key={d} className="text-[10px] text-zinc-400 break-words">
          • {d}
        </p>
      ))}
      <div className="flex flex-wrap gap-1 pt-0.5">
        {rows.map((r) => (
          <span key={r.symbol} title={theses[r.symbol]?.whyHold ?? ''} className="text-[10px] px-1.5 py-0.5 rounded border border-white/10 text-zinc-200 tabular">
            {r.semafor.emoji} {r.symbol} {r.semafor.temperature}
          </span>
        ))}
      </div>
    </section>
  );
}
