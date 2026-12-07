import { useState } from 'react';
import { toast } from 'sonner';
import { Landmark } from 'lucide-react';
import { CopyPill } from '@/components/advisor/TerminalPrimitives';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';
import type { LeverageAssetKey } from '@/lib/phase1/leverage';
import type { Advisor, usePhase1 } from './usePhase1';

/** Simple DeFi leverage module: one compact action box per asset (advisory only — nothing executes on-chain). */
export function LeverageModule({ advisor, p1 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1> }) {
  const [editing, setEditing] = useState<LeverageAssetKey | null>(null);
  const [coll, setColl] = useState('');
  const [debt, setDebt] = useState('');
  const keys: LeverageAssetKey[] = ['WBTC', 'wstETH', 'JitoSOL'];

  return (
    <section data-testid="leverage-module" className="obsidian-card p-3.5 space-y-2.5">
      <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
        <Landmark className="w-3.5 h-3.5 text-purple-300" /> DeFi páka · 67 % Cold Storage / max 33 % DeFi
      </h2>
      {keys.map((k) => {
        const b = p1.leverageBoxes[k];
        const tone =
          b.overTrigger || b.nearLiquidation
            ? 'border-rose-500/40'
            : b.action === 'UNWIND' || b.action === 'ADD_COLLATERAL_OR_REPAY'
              ? 'border-amber-500/40'
              : 'border-white/[0.07]';
        return (
          <div key={k} className={`rounded-xl bg-[#111620] border p-3 space-y-2 ${tone}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">{k}</p>
              <p className="text-[10px] text-zinc-500 truncate">{b.spec.venueSk}</p>
            </div>
            <p className="text-[10px] text-zinc-400">
              Max {b.spec.maxLeverage.toFixed(2)}× · cieľ LTV {fmtPct(b.spec.targetLtvPct, 1)} ·{' '}
              {b.spec.manualAlert
                ? `manuálny alert pri LTV > ${b.spec.repayTriggerLtvPct} %`
                : `Auto-Repay ${b.spec.repayTriggerLtvPct} % → ${b.spec.repayToLtvPct} %`}
            </p>
            {b.telemetry && (
              <div data-testid={`lev-telemetry-${k}`} className="grid grid-cols-3 gap-1 text-[10px] data-value">
                {[
                  ['HF', b.telemetry.healthFactor.toFixed(2)],
                  ['Ratio', `${b.telemetry.ratioPct.toFixed(1)} %`],
                  ['Páka', Number.isFinite(b.telemetry.leverage) ? `${b.telemetry.leverage.toFixed(2)}×` : '—'],
                  ['Kolaterál', fmtUsd(b.telemetry.collateralUsd, 0)],
                  ['Dlh', `${fmtUsd(b.telemetry.debtUsd, 0)} USDC`],
                  ['Likvidácia', fmtUsd(b.telemetry.liqPriceUsd, 0), `${b.telemetry.toLiquidationPct.toFixed(1)} %`],
                ].map(([l, v, sub]) => (
                  <div key={l} className="rounded-md bg-white/[0.03] border border-white/[0.05] px-1.5 py-1 min-w-0">
                    <p className="text-zinc-500 leading-tight">{l}</p>
                    <p className="text-zinc-100 font-medium leading-tight whitespace-nowrap">{v}</p>
                    {sub && <p className={`leading-tight whitespace-nowrap ${b.nearLiquidation ? 'text-rose-300' : 'text-zinc-400'}`}>{sub}</p>}
                  </div>
                ))}
              </div>
            )}
            <div
              data-testid={`lev-state-${k}`}
              className={b.state === 'C' ? 'rounded-lg bg-rose-500/12 border border-rose-500/40 px-2 py-1.5 space-y-0.5' : b.state ? 'space-y-0.5' : ''}
            >
              <p data-testid={`lev-headline-${k}`} className={`text-xs font-semibold leading-snug break-words ${b.state === 'C' ? 'text-rose-200' : b.state === 'A' ? 'text-amber-200' : b.state === 'B' ? 'text-emerald-300' : 'text-zinc-100'}`}>
                {b.headlineSk}
              </p>
              {b.noteSk && <p className={`text-[10px] leading-snug ${b.state === 'C' ? 'text-rose-200/90' : 'text-zinc-400'}`}>{b.noteSk}</p>}
            </div>
            {b.options.map((o) => (
              <div key={o.labelSk} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
                <span className="text-[11px] text-zinc-100 leading-snug break-words min-w-0 data-value">{o.labelSk}</span>
                <CopyPill valueToCopy={o.copyValue} label={o.copyLabelSk} className="shrink-0" />
              </div>
            ))}
            <p className="text-[10px] text-zinc-500">
              LTV {b.ltvPct !== null && Number.isFinite(b.ltvPct) ? fmtPct(b.ltvPct, 1) : '—'}{b.telemetry ? '' : ` · likvidácia ${fmtUsd(b.liqPriceUsd)}`}
              {b.defiSharePct !== null ? ` · v DeFi ${fmtPct(b.defiSharePct, 1)} (max 33 %)` : ''}
              {k === 'JitoSOL' && p1.kaminoBorrow
                ? ` · Kamino USDC úrok ${fmtPct(p1.kaminoBorrow.borrowApyPct, 2)}${p1.kaminoBorrow.lastKnown ? ' (posledná známa)' : ''}`
                : ''}
              {b.brakeReasonSk ? ` · brzda: ${b.brakeReasonSk}` : ''}
            </p>
            {b.unwindStepsUsd.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5">
                {b.unwindStepsUsd.map((usd, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={async () => {
                      await advisor.recordUnwindStep(k, usd, i + 1);
                      toast.success(`Unwind krok ${i + 1} zapísaný do Denníka.`);
                    }}
                    className="py-1.5 rounded-lg bg-amber-500/12 border border-amber-500/30 text-amber-200 text-[10px] font-medium"
                  >
                    Krok {i + 1}: {fmtUsd(usd, 0)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <CopyPill valueToCopy={b.commandSk} label="Kopírovať príkaz" />
              <button
                type="button"
                onClick={async () => {
                  await advisor.recordLeverageCommand(k, b.commandSk, 0);
                  toast.success(`${k}: príkaz zapísaný do Denníka.`);
                }}
                className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-[10px] font-medium"
              >
                Zapísať
              </button>
              {k !== 'WBTC' && (
                <button
                  type="button"
                  onClick={() => {
                    const cur = advisor.leveragePositions[k];
                    setEditing(editing === k ? null : k);
                    setColl(String(cur?.collateralQty ?? 0));
                    setDebt(String(cur?.debtUsd ?? 0));
                  }}
                  className="ml-auto px-2 py-1 rounded-lg bg-white/[0.04] border border-white/[0.1] text-zinc-300 text-[10px]"
                >
                  Pozícia
                </button>
              )}
            </div>
            {editing === k && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="text-[10px] text-zinc-400 space-y-1">
                  <span className="block">Kolaterál ({k === 'JitoSOL' ? 'SOL' : k})</span>
                  <input value={coll} onChange={(e) => setColl(e.target.value)} inputMode="decimal" className="w-full rounded-lg bg-[#0B0F17] border border-white/[0.1] px-2 py-1 text-xs text-white" />
                </label>
                <label className="text-[10px] text-zinc-400 space-y-1">
                  <span className="block">Dlh (USDC)</span>
                  <input value={debt} onChange={(e) => setDebt(e.target.value)} inputMode="decimal" className="w-full rounded-lg bg-[#0B0F17] border border-white/[0.1] px-2 py-1 text-xs text-white" />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    advisor.updateLeveragePosition(k, {
                      collateralQty: Number(coll.replace(',', '.')) || 0,
                      debtUsd: Number(debt.replace(',', '.')) || 0,
                    });
                    setEditing(null);
                  }}
                  className="col-span-2 py-1.5 rounded-lg bg-emerald-500 text-[#05080A] text-xs font-semibold"
                >
                  Uložiť pozíciu
                </button>
              </div>
            )}
          </div>
        );
      })}
      <p className="text-[10px] text-zinc-500">Iba odporúčania — nič sa neodosiela, kľúče sa nikde nezadávajú.</p>
    </section>
  );
}
