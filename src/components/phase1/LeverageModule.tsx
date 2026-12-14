import { LeverageDcaBlock } from '@/components/phase85/LeverageDcaBlock';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { FX_BADGE_SK } from '@/lib/phase7/loanShifter';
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
  const multiAave = p1.aaveAccount?.view.multi === true;

  return (
    <section data-testid="leverage-module" className="obsidian-card p-3.5 space-y-2.5">
      <h2 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
        <Landmark className="w-3.5 h-3.5 text-purple-300" /> DeFi páka · 67 % Cold Storage / max 33 % DeFi
      </h2>
      <AaveAccountCard p1={p1} />
      <KaminoLiveCard p1={p1} />
      {keys.map((k) => {
        const b = p1.leverageBoxes[k];
        const d = p1.leverageDca?.[k] ?? null;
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
                {(d
                  ? [
                      ['HF', d.hf === null ? (b.telemetry.debtUsd > 0 ? '—' : '∞') : d.hf.toFixed(2)],
                      ['Ratio', d.ltvPct && d.ltvPct > 0 ? `${(10000 / d.ltvPct).toFixed(1)} %` : '—'],
                      ['LT', `${d.ltPct.toFixed(d.ltPct % 1 ? 2 : 0)} %`],
                      ['Kolaterál', fmtUsd(b.telemetry.collateralUsd, 0)],
                      ['Dlh', `${fmtUsd(b.telemetry.debtUsd, 0)} USDC`],
                      d.liqNoteSk === 'N/A (multi-kolaterál)'
                        ? ['Likvidácia', 'N/A', 'multi-kolaterál']
                        : ['Likvidácia', d.liqPriceUsd === null ? '—' : fmtUsd(d.liqPriceUsd, 0), d.liqNoteSk ?? ''],
                    ]
                  : [
                      ['HF', b.telemetry.healthFactor.toFixed(2)],
                      ['Ratio', `${b.telemetry.ratioPct.toFixed(1)} %`],
                      ['Páka', Number.isFinite(b.telemetry.leverage) ? `${b.telemetry.leverage.toFixed(2)}×` : '—'],
                      ['Kolaterál', fmtUsd(b.telemetry.collateralUsd, 0)],
                      ['Dlh', `${fmtUsd(b.telemetry.debtUsd, 0)} USDC`],
                      multiAave && k !== 'JitoSOL'
                        ? ['Likvidácia', 'N/A', 'multi-kolaterál']
                        : ['Likvidácia', fmtUsd(b.telemetry.liqPriceUsd, 0), `${b.telemetry.toLiquidationPct.toFixed(1)} %`],
                    ]
                ).map(([l, v, sub]) => (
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
                {d?.headlineOverrideSk ?? b.headlineSk}
              </p>
              {!d?.calmOnly && b.noteSk && <p className={`text-[10px] leading-snug ${b.state === 'C' ? 'text-rose-200/90' : 'text-zinc-400'}`}>{b.noteSk}</p>}
            </div>
            {(d?.hideOptions && b.action === 'ADD_COLLATERAL_OR_REPAY' ? [] : b.options).map((o) => (
              <div key={o.labelSk} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5">
                <span className="text-[11px] text-zinc-100 leading-snug break-words min-w-0 data-value">{o.labelSk}</span>
                <CopyPill valueToCopy={o.copyValue} label={o.copyLabelSk} className="shrink-0" />
              </div>
            ))}
            <LeverageDcaBlock k={k} p1={p1} unitSk={k === 'JitoSOL' && p1.kaminoLive?.priceSk === 'JitoSOL' ? 'JitoSOL' : k === 'JitoSOL' ? 'SOL' : k} />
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
      <LoanShifterBlock p1={p1} />
      <p className="text-[10px] text-zinc-500">Iba odporúčania — nič sa neodosiela, kľúče sa nikde nezadávajú.</p>
    </section>
  );
}

const fmtQty = (q: number) => (q >= 1 ? q.toFixed(4) : q.toPrecision(4)).replace(/(\.\d*?[1-9])0+$/, '$1');

/** Phase 7 — live Aave V3 (Arbitrum) shared account, 1:1 with DeFi Saver (read-only on-chain). */
function KaminoLiveCard({ p1 }: { p1: ReturnType<typeof usePhase1> }) {
  const k = p1.kaminoLive;
  if (!k) return null;
  const p = k.position;
  const short = `${k.wallet.slice(0, 4)}…${k.wallet.slice(-4)}`;
  return (
    <div data-testid="kamino-live" className="rounded-xl bg-[#111620] border border-teal-400/25 p-3 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-white">Kamino · živá pozícia (read-only)</p>
        <p className="text-[10px] text-zinc-500 data-value whitespace-nowrap">{short}{k.fromSettings ? '' : ' · hlavná SOL'}</p>
      </div>
      {k.loading ? (
        <p className="text-[11px] text-zinc-400">Načítavam Kamino API…</p>
      ) : p && p.totalDepositUsd > 0 ? (
        <div className="grid grid-cols-3 gap-1 text-[10px] data-value">
          {[
            ['JitoSOL kolaterál', fmtUsd(p.jitoCollateralUsd, 0)],
            ['USDC dlh', fmtUsd(p.debtUsd, 0)],
            ['LTV', `${p.ltvPct.toFixed(1)} %`],
            ['Páka', `${p.leverage.toFixed(2)}×`],
            ['Likv. LTV', `${p.liquidationLtvPct.toFixed(0)} %`],
            ['Likvidácia', k.liqPriceUsd === null ? '—' : `${fmtUsd(k.liqPriceUsd, 2)} ${k.priceSk}`],
          ].map(([l, v]) => (
            <div key={l} className="rounded-md bg-white/[0.03] border border-white/[0.05] px-1.5 py-1 min-w-0">
              <p className="text-zinc-500 leading-tight">{l}</p>
              <p className="text-zinc-100 font-medium leading-tight break-words">{v}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-zinc-400">Na Kamino (Main Market) zatiaľ žiadna pozícia — štartovací príkaz je v boxe JitoSOL.</p>
      )}
      {k.error && <p className="text-[10px] text-amber-300 break-words">{k.error}</p>}
    </div>
  );
}

function AaveAccountCard({ p1 }: { p1: ReturnType<typeof usePhase1> }) {
  const acc = p1.aaveAccount;
  if (!acc) return null;
  const m = acc.metrics;
  const cells: Array<[string, string]> = [
    ['LTV', m.ltvPct === null ? '—' : `${m.ltvPct.toFixed(2)} %`],
    ['Ratio', m.ratioPct === null ? '—' : `${m.ratioPct.toFixed(1)} %`],
    ['Páka', m.leverage === null ? '—' : `${m.leverage.toFixed(2)}×`],
    ['HF', m.healthFactor === null ? '∞' : m.healthFactor.toFixed(2)],
    ['Do likvid.', m.distanceToLiquidationPct === null ? '—' : `${m.distanceToLiquidationPct.toFixed(1)} %`],
    ['LT', `${acc.liquidationThresholdPct.toFixed(2)} %`],
  ];
  return (
    <div data-testid="aave-account" className="rounded-xl bg-[#111620] border border-purple-500/25 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-white">Aave V3 účet · Arbitrum</p>
        <p className="text-[10px] text-zinc-500 shrink-0">{acc.readFrom === 'SMART_WALLET' ? 'DeFi Saver Smart Wallet' : 'hlavná Arbitrum adresa'}</p>
      </div>
      <div className="grid grid-cols-3 gap-1 text-[10px] data-value">
        {cells.map(([l, v]) => (
          <div key={l} className="rounded-md bg-white/[0.03] border border-white/[0.05] px-1.5 py-1 min-w-0">
            <p className="text-zinc-500 leading-tight">{l}</p>
            <p className="text-zinc-100 font-medium leading-tight whitespace-nowrap">{v}</p>
          </div>
        ))}
      </div>
      <p data-testid="aave-liq" className="text-[11px] text-zinc-200 data-value break-words">
        {acc.view.liqLabelSk}
        {acc.view.accountDropPct !== null ? ` · pokles účtu do likvidácie ${acc.view.accountDropPct.toFixed(1)} %` : ''}
      </p>
      {acc.view.legs.length > 0 && (
        <div data-testid="aave-supply" className="space-y-0.5">
          {acc.view.legs.map((l) => (
            <p key={l.symbol} className="text-[10px] text-zinc-400 data-value break-words">
              Supply {l.symbol}: {fmtQty(l.qty)} ks · {l.usd === null ? '—' : fmtUsd(l.usd, 0)}
            </p>
          ))}
        </div>
      )}
      <p className="text-[10px] text-zinc-500 data-value break-words">
        Kolaterál {fmtUsd(acc.collateralUsd, 0)} · Dlh {fmtUsd(acc.debtUsd, 0)} · getUserAccountData on-chain
      </p>
    </div>
  );
}

/** Phase 7 — quiet "Loan Shifter" (DefiLlama free /lendBorrow + /pools), collapsible. */
function LoanShifterBlock({ p1 }: { p1: ReturnType<typeof usePhase1> }) {
  const [open, setOpen] = useState(false);
  const s = p1.loanShift;
  const tone = s.status === 'SHIFT' || s.status === 'OPEN' ? 'text-emerald-300' : 'text-zinc-300';
  const row = (c: NonNullable<typeof s.best>) => (
    <div key={c.market.id} className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5 space-y-0.5">
      <p className="text-[11px] text-zinc-100 data-value break-words">
        {c.market.protocol} · {c.market.chain} · {c.market.collateral}/{c.market.debt}
        {c.fxRisk && <span className="ml-1 inline-block text-[9px] px-1 py-0.5 rounded border border-amber-500/40 text-amber-200 bg-amber-500/10">{FX_BADGE_SK}</span>}
      </p>
      <p className="text-[10px] text-zinc-400 data-value break-words">
        Borrow {c.market.borrowApyPct.toFixed(2)} %{c.fxRisk ? ` (+3.5 % FX = ${c.effectiveApyPct.toFixed(2)} %)` : ''} · max LTV {c.market.maxLtvPct.toFixed(0)} % · TVL {fmtUsd(c.market.tvlUsd, 0)} · util. {c.market.utilizationPct === null ? '—' : `${c.market.utilizationPct.toFixed(0)} %`}
      </p>
      {c.savingsUsdYr > 0 && (
        <p className="text-[10px] text-zinc-500 data-value break-words">
          Úspora ~{fmtUsd(c.savingsUsdYr, 0)}/rok · náklady presunu ~{fmtUsd(c.costUsd, 0)}{c.paybackDays !== null ? ` · návratnosť ${Math.ceil(c.paybackDays)} d` : ''}
        </p>
      )}
    </div>
  );
  return (
    <div data-testid="loan-shifter" className="rounded-xl bg-[#111620] border border-white/[0.07]">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left">
        <span className="text-xs font-semibold text-white">Optimalizátor protokolu (Loan Shifter)</span>
        <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <p data-testid="loan-shifter-headline" className={`px-3 pb-2 -mt-1 text-[11px] leading-snug break-words ${tone}`}>{s.headlineSk}</p>
      {open && (
        <div className="px-3 pb-3 space-y-1.5">
          {s.current && (
            <p className="text-[10px] text-zinc-400 data-value break-words">
              Aktuálne: Aave V3 · Arbitrum · {s.current.collateral}/USDC · borrow {s.current.borrowApyPct.toFixed(2)} % · max LTV {s.current.maxLtvPct.toFixed(0)} % · util. {s.current.utilizationPct === null ? '—' : `${s.current.utilizationPct.toFixed(0)} %`}
            </p>
          )}
          {s.best && row(s.best)}
          {s.alternatives.map(row)}
          <ul className="space-y-0.5">
            {s.assumptionsSk.map((a) => (
              <li key={a} className="text-[9px] text-zinc-500 leading-snug break-words">• {a}</li>
            ))}
            {s.lastKnown && <li className="text-[9px] text-amber-300/80">• DefiLlama nedostupné — posledné známe dáta.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
