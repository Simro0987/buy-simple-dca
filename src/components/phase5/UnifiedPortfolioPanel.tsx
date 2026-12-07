import { useMemo, useState } from 'react';
import { ChevronDown, Layers, PlusCircle, Wallet } from 'lucide-react';
import { TokenLogo } from '@/components/TokenLogo';
import { CopyPill, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';
import { formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { computePortfolioPnlSummary } from '@/lib/portfolioAnalytics';
import { computeTakeProfits } from '@/lib/phase1/rotationLock';
import { atrLimitDiscountPct } from '@/lib/phase1/format';
import type { AdvisorSymbol } from '@/lib/advisorAssets';
import { lossLockBadge } from '@/lib/phase6/profitDrip';
import {
  ROLE_BADGE_CLASS,
  UNIFIED_FILTERS,
  buildUnifiedPositions,
  filterUnified,
  formatDebtLine,
  summarizeUnified,
  type UnifiedFilter,
} from '@/lib/phase5/unifiedPortfolio';
import type { Advisor } from '@/components/phase1/usePhase1';
import { useLiveApy } from '@/components/phase1/useLiveApy';
import type { usePhase2 } from '@/components/phase2/usePhase2';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { CustodyExposureCard } from '@/components/phase8/CustodyExposureCard';

const STAKING_YIELD = new Set(['wstETH', 'SOL', 'HYPE', 'sUSDS']);

function q6(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  return Math.abs(v) >= 1 ? v.toFixed(2) : Math.abs(v) >= 0.01 ? v.toFixed(4) : v.toFixed(6);
}

/** Phase 5 — one total multi-asset overview + one "Všetky pozície" list with quick filters. */
export function UnifiedPortfolioPanel({
  advisor,
  p2,
  p8,
  onOpenStakingModal,
}: {
  advisor: Advisor;
  p2: ReturnType<typeof usePhase2>;
  p8?: ReturnType<typeof usePhase8>;
  onOpenStakingModal: (symbol: AdvisorSymbol) => void;
}) {
  const [filter, setFilter] = useState<UnifiedFilter>('ALL');
  const [open, setOpen] = useState<string | null>(null);
  const { tags } = useLiveApy();
  const { portfolio, vault, systemState, marketCache, transactions, discoveredWalletTokens, leveragePositions: lpRaw, walletDrift } = advisor;
  // Phase 7: on-chain aArbWstETH supply (Aave V3) counts as wstETH collateral in the unified view
  const aaveSupplyWstEth = walletDrift.latestDefiSaver?.collateralWstEth ?? 0;
  const leveragePositions = useMemo(() => {
    const w = lpRaw.wstETH ?? { collateralQty: 0, debtUsd: 0 };
    return aaveSupplyWstEth > w.collateralQty ? { ...lpRaw, wstETH: { ...w, collateralQty: aaveSupplyWstEth } } : lpRaw;
  }, [lpRaw, aaveSupplyWstEth]);
  const btcPx = marketCache?.btc_price_usd ?? 0;

  const positions = useMemo(
    () =>
      buildUnifiedPositions({
        dcaHoldings: portfolio.dcaHoldings,
        vaultHoldings: vault.holdings,
        dynamicPositions: p2.positions,
        walletTokens: discoveredWalletTokens,
        ctx: {
          btcPriceUsd: btcPx,
          coldStorageBtc: portfolio.custody.coldStorageBtc,
          arbWbtc: portfolio.custody.arbWbtc,
          defiDebtUsdc: systemState.defi_debt_usdc,
          leveragePositions,
          aaveSupplyWstEth,
        },
      }),
    [portfolio, vault.holdings, p2.positions, discoveredWalletTokens, btcPx, systemState.defi_debt_usdc, leveragePositions, aaveSupplyWstEth],
  );

  const invested = useMemo(() => {
    const cost = discoveredWalletTokens.reduce((s, t) => s + Math.max(0, t.quantity * t.avgBuyPriceUsd), 0);
    return computePortfolioPnlSummary({ portfolio, vault, transactions, market: marketCache, discoveredWalletCostUsd: cost }).investedCapitalUsd;
  }, [portfolio, vault, transactions, marketCache, discoveredWalletTokens]);

  const sum = useMemo(
    () => summarizeUnified(positions, invested, advisor.realizedProfits.totalUsd + (p2.realizedRemovedUsd ?? 0)),
    [positions, invested, advisor.realizedProfits.totalUsd, p2.realizedRemovedUsd],
  );
  const shown = filterUnified(positions, filter);
  const bm = portfolio.benchmark;
  const pnlUp = (sum.unrealizedPnlUsd ?? 0) >= 0;

  return (
    <div className="space-y-3">
      {/* 1. ONE TOTAL OVERVIEW */}
      <section data-testid="unified-overview" className="obsidian-card p-4 space-y-3">
        <p className="obsidian-kicker flex items-center gap-1.5">
          <Wallet className="w-3.5 h-3.5 text-emerald-300" /> Celkový majetok · Krypto + Akcie & ETF + Komodity + Rezerva
        </p>
        <p data-testid="unified-total" className="text-3xl font-semibold tracking-tight text-white data-value">
          {formatUsd(sum.totalUsd, 2)}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="obsidian-tile p-2.5 min-w-0">
            <p className="text-[10px] text-zinc-400">Nerealizované PnL</p>
            <p data-testid="unified-pnl" className={`text-sm font-semibold data-value ${pnlUp ? 'text-emerald-400' : 'text-rose-400'}`}>
              {sum.unrealizedPnlUsd === null ? '—' : `${pnlUp ? '+' : ''}${formatUsd(sum.unrealizedPnlUsd, 2)}`}
            </p>
            <p className="text-[10px] text-zinc-500 data-value">
              {sum.unrealizedPnlUsd === null
                ? 'chýba nákupná cena (zapíš nákup)'
                : `${formatPct(sum.unrealizedPnlPct, 1, true)} z vkladu ${formatUsd(sum.investedUsd, 0)}`}
            </p>
          </div>
          <div className="obsidian-tile p-2.5 min-w-0">
            <p className="text-[10px] text-zinc-400">Vybrané zisky (kumulatívne)</p>
            <p data-testid="unified-realized" className="text-sm font-semibold text-white data-value">
              {formatUsd(sum.realizedUsd, 2)}
            </p>
            {p2.realizedRemovedUsd ? (
              <p className="text-[10px] text-zinc-500 data-value">vr. odobratých {formatUsd(p2.realizedRemovedUsd, 0)}</p>
            ) : (
              <p className="text-[10px] text-zinc-500">z Denníka</p>
            )}
          </div>
        </div>

        <div className="space-y-1.5" data-testid="unified-allocation">
          <p className="text-[11px] font-medium text-zinc-300">Graf rozloženia (triedy aktív)</p>
          <div className="h-2.5 rounded-full bg-[#111620] overflow-hidden flex border border-white/[0.06]">
            {sum.byClass
              .filter((c) => c.usd > 0)
              .map((c) => (
                <div key={c.key} style={{ width: `${c.pct}%`, background: c.color }} className="h-full" title={`${c.labelSk} ${c.pct} %`} />
              ))}
          </div>
          <ul className="grid grid-cols-1 gap-1">
            {sum.byClass.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="flex items-center gap-1.5 min-w-0 text-zinc-300">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} />
                  {c.labelSk}
                </span>
                <span className="data-value text-zinc-200 whitespace-nowrap">
                  {formatUsd(c.usd, 0)} · {c.pct.toFixed(1)} %
                </span>
              </li>
            ))}
          </ul>
          <p data-testid="unified-benchmark-note" className="text-[10px] text-zinc-500 leading-snug">
            100 % BTC Benchmark (Alfa) sa počíta iba z krypto DCA časti ({formatUsd(sum.benchmarkBaseUsd, 0)}) — akcie, zlato ani sUSDS ho neskresľujú.
            {bm.hasBenchmarkData ? ` Alfa: ${formatPct(bm.alphaPct, 1, true)}.` : ''}
          </p>
        </div>
      </section>

      {p8 && <CustodyExposureCard p8={p8} />}

      {/* 2. ONE LIST OF ALL POSITIONS + QUICK FILTERS */}
      <section data-testid="unified-positions" className="obsidian-card p-3.5 space-y-2.5">
        <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-300" /> Všetky pozície ({positions.length})
        </h2>
        <div role="tablist" aria-label="Filter tried aktív" className="grid grid-cols-5 gap-1">
          {UNIFIED_FILTERS.map((f) => {
            const n = filterUnified(positions, f.key).length;
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`unified-filter-${f.key}`}
                onClick={() => setFilter(f.key)}
                className={`min-w-0 rounded-lg border px-0.5 py-1.5 text-[10px] leading-tight font-medium text-center transition ${
                  active ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'bg-[#111620] border-white/[0.06] text-zinc-400'
                }`}
              >
                <span className="block">{f.labelSk}</span>
                <span className="block data-value text-[9px] opacity-70">{n}</span>
              </button>
            );
          })}
        </div>

        {shown.length === 0 && <p className="text-[11px] text-zinc-500">V tejto kategórii zatiaľ nič nedržíš.</p>}
        {shown.map((p) => {
          const isOpen = open === p.id;
          const L = p.layers;
          const apy = tags[p.symbol];
          const m = marketCache?.payload?.assets?.[p.symbol as keyof NonNullable<typeof marketCache>['payload']['assets']];
          const lmt = p.source === 'DCA' ? atrLimitDiscountPct(m?.atr_14d_usd, m?.price_usd) : null;
          const tp = p.source === 'DCA' ? computeTakeProfits(p.avgCostUsd, p.priceUsd) : null;
          return (
            <article key={p.id} data-testid={`unified-card-${p.symbol}`} className="rounded-xl bg-[#111620] border border-white/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <TokenLogo symbol={p.symbol} size="md" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-semibold text-white">{p.symbol}</span>
                      <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${ROLE_BADGE_CLASS[p.role]}`}>{p.role}</span>
                    </div>
                    {lossLockBadge(advisor.cycle.sBtc, p.role === 'SATELIT' ? 'SATELLITE' : p.role === 'HIGH-BETA' ? 'HIGH_BETA' : p.role, p.pnlPct) && (
                      <span className="mt-0.5 inline-block text-[9px] font-semibold px-1.5 py-0.5 rounded border bg-orange-500/15 text-orange-300 border-orange-500/40">
                        {lossLockBadge(advisor.cycle.sBtc, p.role === 'SATELIT' ? 'SATELLITE' : 'HIGH_BETA', p.pnlPct)}
                      </span>
                    )}
                    <p className="text-[11px] text-zinc-400 data-value break-words">
                      {q6(p.quantity)} ks · {formatPriceUsd(p.priceUsd)}
                      {p.avgCostUsd ? ` · Priem. ${formatPriceUsd(p.avgCostUsd)}` : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-white data-value whitespace-nowrap">{formatUsd(p.valueUsd, 2)}</p>
                  <p className="text-[11px] data-value whitespace-nowrap text-zinc-400">
                    {sum.totalUsd > 0 ? `${((p.valueUsd / sum.totalUsd) * 100).toFixed(1)} %` : '—'}
                    {p.pnlPct !== null && (
                      <span className={p.pnlPct >= 0 ? ' text-emerald-400' : ' text-rose-400'}> · {formatPct(p.pnlPct, 1, true)}</span>
                    )}
                  </p>
                </div>
              </div>
              {(apy || lmt !== null) && (
                <div className="flex flex-wrap gap-1.5">
                  {apy && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/12 text-teal-300 border border-teal-500/28">
                      APY {formatPct(apy.apyPct, 2)} · {apy.labelSk}
                      {apy.lastKnown ? ' (posledná známa)' : ''}
                    </span>
                  )}
                  {lmt !== null && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/25">
                      LMT zľava {formatPct(lmt, 2)} (0.85× 14D ATR)
                    </span>
                  )}
                </div>
              )}
              <button
                type="button"
                aria-expanded={isOpen}
                data-testid={`unified-breakdown-${p.symbol}`}
                onClick={() => setOpen(isOpen ? null : p.id)}
                className="w-full flex items-center justify-between text-[11px] text-zinc-400"
              >
                <span className="flex items-center gap-1">
                  <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} /> Rozklad stavov
                </span>
                <span className="data-value">Čistá {q6(L.net)}</span>
              </button>
              {isOpen && (
                <div className="text-[11px] text-zinc-300 space-y-0.5 data-value">
                  <p>Voľné: {q6(L.free)}</p>
                  <p>Stakované: {q6(L.staked)}</p>
                  <p>Kolaterál: {q6(L.collateral)}</p>
                  <p data-testid={`unified-debt-${p.symbol}`}>{formatDebtLine(L.debtUsd, L.debt, p.symbol)}</p>
                  <p className="text-white font-semibold">= Čistá pozícia: {q6(L.net)} {p.symbol}</p>
                  {tp && (
                    <p className="text-zinc-400 pt-1">
                      {tp.locked ? `Zisk pod limitom (+15 %) — TP zamknuté do ${formatUsd(tp.lockPriceUsd)}` : 'TP odomknuté'}
                      {' · '}
                      {tp.tp.map((t) => `${t.label} ${formatUsd(t.priceUsd)}${t.hit ? ' ✓' : ''}`).join(' · ')}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <CopyPill valueToCopy={formatDotDecimal(p.valueUsd, 2)} label="Kopír. USD" />
                    <CopyPill valueToCopy={formatDotDecimal(p.quantity, 4)} label="Kopír. ks" />
                    {STAKING_YIELD.has(p.symbol) && (p.source === 'DCA' || p.source === 'VAULT') && (
                      <button
                        type="button"
                        onClick={() => onOpenStakingModal(p.symbol as AdvisorSymbol)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/28 text-[10px] font-medium text-emerald-300"
                      >
                        <PlusCircle className="w-3 h-3" /> Staking výnos
                      </button>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
