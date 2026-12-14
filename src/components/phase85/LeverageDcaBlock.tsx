import { useEffect, useState } from 'react';
import { CopyPill } from '@/components/advisor/TerminalPrimitives';
import { fmtUsd } from '@/lib/phase1/format';
import type { LeverageAssetKey } from '@/lib/phase1/leverage';
import { automationBaselineOf, automationChanged, readAutomationBaseline, writeAutomationBaseline } from '@/lib/phase85/leverageDca';
import type { usePhase1 } from '@/components/phase1/usePhase1';

const q = (v: number) => (v >= 1 ? v.toFixed(4) : v.toPrecision(4)).replace(/(\.\d*?[1-9])0+$/, '$1');

/** Phase 8.5 — weekly Collateral DCA, Borrow DCA tranche and Auto-Repay / Auto-Boost recommendation for one box. */
export function LeverageDcaBlock({ k, p1, unitSk }: { k: LeverageAssetKey; p1: ReturnType<typeof usePhase1>; unitSk: string }) {
  const v = p1.leverageDca?.[k];
  const [alert, setAlert] = useState(false);
  const rec = v?.automation;
  useEffect(() => {
    if (!rec || !rec.available) return;
    const prev = readAutomationBaseline(k);
    if (!prev) {
      writeAutomationBaseline(k, automationBaselineOf(rec));
      return;
    }
    if (automationChanged(prev, rec)) {
      setAlert(true);
      writeAutomationBaseline(k, automationBaselineOf(rec));
    }
  }, [rec?.available, rec?.repayTriggerPct, rec?.repayTargetPct, rec?.boostOn, rec?.boostTargetPct, rec?.boostTriggerPct, k]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return null;
  const tool = k === 'JitoSOL' ? 'Kamino' : 'DeFi Saver';
  return (
    <div data-testid={`lev-dca-${k}`} className="space-y-1.5">
      {v.collateral && !v.calmOnly && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-sky-400/[0.06] border border-sky-400/25 px-2 py-1.5">
          <span className="text-[11px] text-sky-100 leading-snug break-words min-w-0 data-value">
            Kolaterál DCA: {q(v.collateral.qty)} {unitSk} ({fmtUsd(v.collateral.usd, 2)}) do DeFi = {(v.collateral.share * 100).toFixed(0)} % týždenného nákupu · zvyšok Cold
            {k === 'JitoSOL' ? ' · rezerva ≥ 0.05 SOL na gas' : ''}
          </span>
          <CopyPill valueToCopy={q(v.collateral.qty)} label="Kopírovať ks" className="shrink-0" />
        </div>
      )}
      {v.borrow?.show && !v.calmOnly && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-500/[0.07] border border-emerald-500/30 px-2 py-1.5">
          <span className="text-[11px] text-emerald-100 leading-snug break-words min-w-0 data-value">
            Borrow DCA: požičaj ${v.borrow.trancheUsd.toFixed(2)} USDC tento týždeň (voľná kapacita {fmtUsd(v.borrow.freeCapacityUsd, 0)})
          </span>
          <CopyPill valueToCopy={v.borrow.trancheUsd.toFixed(2)} label="Kopírovať USDC" className="shrink-0" />
        </div>
      )}
      <div data-testid={`lev-automation-${k}`} className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5 text-[10px] text-zinc-300 leading-snug break-words data-value space-y-0.5">
        {!v.automation.available ? (
          <p>Automatizácia {tool} dostupná od $500 kolaterálu</p>
        ) : (
          <>
            <p>
              Auto-Repay: spúšťač {v.automation.repayTriggerPct} % → cieľ {v.automation.repayTargetPct} % Ratio
            </p>
            {v.automation.boostOn ? (
              <p>
                Auto-Boost: cieľ {v.automation.boostTargetPct} % · spúšťač {v.automation.boostTriggerPct} % Ratio
              </p>
            ) : (
              <p className="font-semibold text-amber-300">Auto-Boost: VYPNÚŤ</p>
            )}
            {alert && <p className="text-amber-200">Zmeň nastavenie {tool} — odporúčanie sa posunulo o ≥ 25 % Ratio alebo zmenilo stav.</p>}
          </>
        )}
      </div>
    </div>
  );
}
