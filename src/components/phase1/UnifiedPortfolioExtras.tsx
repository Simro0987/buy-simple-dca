import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Shield, Snowflake, Truck, Trophy } from 'lucide-react';
import { computeTakeProfits } from '@/lib/phase1/rotationLock';
import { atrLimitDiscountPct, fmtNum, fmtPct, fmtUsd } from '@/lib/phase1/format';
import type { Advisor, usePhase1 } from './usePhase1';
import { useLiveApy } from './useLiveApy';

function q6(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  return Math.abs(v) >= 1 ? v.toFixed(2) : Math.abs(v) >= 0.01 ? v.toFixed(4) : v.toFixed(6);
}

/** Unified Portfolio (Portfólio + Trezor) Phase 1 extras. */
export function UnifiedPortfolioExtras({ advisor, p1, removedRealizedUsd = 0 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1>; removedRealizedUsd?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const { tags } = useLiveApy();
  const { portfolio, vault, systemState, marketCache } = advisor;
  const btcPx = marketCache?.btc_price_usd ?? 0;
  const cust = portfolio.custody;

  // Counterparty risk: Low = Cold/Native, Medium = LST / DeFi / tokenized
  const lowUsd = cust.coldStorageUsd;
  const totalUsd = portfolio.totalDcaUsd + vault.totalVaultUsd;
  const medUsd = Math.max(0, totalUsd - lowUsd);
  const lowPct = totalUsd > 0 ? (lowUsd / totalUsd) * 100 : 0;

  const rows = [
    ...portfolio.dcaHoldings.filter((h) => h.quantity > 0),
    ...vault.holdings
      .filter((v) => v.quantity > 0)
      .map((v) => ({ asset: { symbol: v.symbol }, quantity: v.quantity, priceUsd: v.priceUsd, valueUsd: v.valueUsd, avgCostUsd: null as number | null })),
  ];

  const breakdown = (sym: string, total: number, price: number) => {
    if (sym === 'BTC') {
      const debtBtc = btcPx > 0 ? systemState.defi_debt_usdc / btcPx : 0;
      return { free: cust.coldStorageBtc, staked: 0, coll: cust.arbWbtc, debt: debtBtc };
    }
    const lk = sym === 'wstETH' ? 'wstETH' : sym === 'SOL' ? 'JitoSOL' : null;
    const pos = lk ? advisor.leveragePositions[lk] : undefined;
    const coll = Math.min(total, pos?.collateralQty ?? 0);
    const debt = pos && price > 0 ? pos.debtUsd / price : 0;
    const isLst = sym === 'wstETH' || sym === 'sUSDS';
    return { free: isLst ? 0 : total - coll, staked: isLst ? total - coll : 0, coll, debt };
  };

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

      <section data-testid="realized-profits" className="obsidian-card px-3.5 py-2.5 space-y-1">
        <p className="text-[11px] text-zinc-300 flex items-center gap-1.5">
          <Trophy className="w-3.5 h-3.5 text-amber-300" /> Vybrané zisky (kumulatívne): <strong className="text-white data-value">{fmtUsd(Math.round((advisor.realizedProfits.totalUsd + removedRealizedUsd) * 100) / 100, 2)}</strong>
        </p>
        {removedRealizedUsd !== 0 && (
          <p className="text-[10px] text-zinc-500">vrátane odobratých pozícií: {fmtUsd(removedRealizedUsd, 2)}</p>
        )}
        {Object.keys(advisor.realizedProfits.bySymbol).length > 0 && (
          <p className="text-[10px] text-zinc-500">
            {Object.entries(advisor.realizedProfits.bySymbol)
              .map(([s, v]) => `${s} ${fmtUsd(v, 0)}`)
              .join(' · ')}
          </p>
        )}
      </section>

      <section data-testid="token-breakdowns" className="obsidian-card p-3.5 space-y-2">
        <h2 className="text-xs font-semibold text-zinc-200">Tokeny · Rozklad stavov</h2>
        {rows.length === 0 && <p className="text-[11px] text-zinc-500">Zatiaľ žiadne pozície.</p>}
        {rows.map((r) => {
          const sym = r.asset.symbol;
          const b = breakdown(sym, r.quantity, r.priceUsd);
          const net = b.free + b.staked + b.coll - b.debt;
          const m = marketCache?.payload?.assets?.[sym as keyof NonNullable<typeof marketCache>['payload']['assets']];
          const lmt = atrLimitDiscountPct(m?.atr_14d_usd, m?.price_usd);
          const apy = tags[sym];
          const tp = computeTakeProfits(r.avgCostUsd, r.priceUsd);
          const isOpen = open === sym;
          return (
            <div key={sym} className="rounded-xl bg-[#111620] border border-white/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">{sym}</p>
                <p className="text-xs text-white data-value">{fmtUsd(r.valueUsd)}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {apy && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/12 text-teal-300 border border-teal-500/28">
                    APY {fmtPct(apy.apyPct, 2)} · {apy.labelSk}
                    {apy.lastKnown ? ' (posledná známa)' : ''}
                  </span>
                )}
                {lmt !== null && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/25">
                    LMT zľava {fmtPct(lmt, 2)} (0.85× 14D ATR)
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : sym)}
                className="w-full flex items-center justify-between text-[11px] text-zinc-400"
              >
                <span className="flex items-center gap-1">
                  <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} /> Rozklad stavov
                </span>
                <span className="data-value">Čistá {q6(net)}</span>
              </button>
              {isOpen && (
                <div className="text-[11px] text-zinc-300 space-y-0.5 data-value">
                  <p>Voľné: {q6(b.free)}</p>
                  <p>Stakované: {q6(b.staked)}</p>
                  <p>Kolaterál: {q6(b.coll)}</p>
                  <p>Dlh: −{q6(b.debt)}</p>
                  <p className="text-white font-semibold">= Čistá pozícia: {q6(net)} {sym}</p>
                  {tp && (
                    <p className="text-zinc-400 pt-1">
                      {tp.locked
                        ? `Zisk pod limitom (+15 %) — TP zamknuté do ${fmtUsd(tp.lockPriceUsd)}`
                        : 'TP odomknuté'}
                      {' · '}
                      {tp.tp.map((t) => `${t.label} ${fmtUsd(t.priceUsd)}${t.hit ? ' ✓' : ''}`).join(' · ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>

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

