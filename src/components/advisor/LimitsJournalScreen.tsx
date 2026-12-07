import { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FileJson,
  Pencil,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdvisorLimitOrder,
  AdvisorTransaction,
  AiBriefingRow,
  MarketCache,
  ProtocolAlertRow,
  SystemState,
} from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { ScoringEngineResult } from '@/lib/scoringEngine';
import type { ExecutionPlanResult } from '@/lib/executionEngine';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import {
  buildDeterministicJsonReport,
  buildTransactionsCsv,
  triggerFileDownload,
} from '@/lib/exportUtils';
import { parseFlexibleNumber } from '@/lib/portfolioImport';
import {
  formatCountdownSk,
  formatDateSk,
  formatPriceUsd,
  formatUsd,
} from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';
import { TokenLogo } from '@/components/TokenLogo';

interface Props {
  systemState: SystemState;
  market: MarketCache | null;
  cycle: CycleEvaluationResult;
  capitulation: CapitulationEngineResult;
  leverage: DefiSaverLeverageResult;
  scoring: ScoringEngineResult;
  execution: ExecutionPlanResult;
  portfolio: PortfolioAndRotationResult;
  vault: VaultEngineResult;
  protocolAlerts: ProtocolAlertRow[];
  latestBriefing: AiBriefingRow | null;
  limitOrders: AdvisorLimitOrder[];
  transactions: AdvisorTransaction[];
  onOpenImportModal: () => void;
  onFillLimitOrder: (orderId: string, actualPriceUsd?: number) => Promise<void>;
  onExpireLimitOrder: (orderId: string) => Promise<void>;
  onUnfilledLimitOrder: (orderId: string, destination: 'NEXT_WEEK' | 'RESERVE') => Promise<void>;
  onEditTransaction: (tx: AdvisorTransaction) => void;
  onDeleteTransaction: (txId: string) => Promise<void>;
}

type SectionTab = 'LIMITS' | 'JOURNAL';
type TxFilter = 'ALL' | 'DCA' | 'LIMIT' | 'ROTATION' | 'VAULT' | 'LEVERAGE' | 'YIELD' | 'COLD';

const TX_TYPE_META: Record<AdvisorTransaction['tx_type'], { label: string; pillClass: string }> = {
  BUY_DCA: {
    label: 'DCA Market',
    pillClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  },
  BUY_LIMIT: {
    label: '7D Limit',
    pillClass: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  },
  ROTATE_TO_BTC: {
    label: 'Rotácia → BTC',
    pillClass: 'bg-sky-400/12 text-sky-300 border-sky-400/28',
  },
  DRIP_OUT_VAULT: {
    label: 'Odliv → Trezor',
    pillClass: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  },
  DRIP_IN_BTC: {
    label: 'Prítok → WBTC',
    pillClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  },
  VAULT_BRIDGE: {
    label: 'Solana Bridge',
    pillClass: 'bg-purple-500/12 text-purple-300 border-purple-400/28',
  },
  COLD_STORAGE_MOVE: {
    label: 'Cold Storage',
    pillClass: 'bg-sky-400/12 text-sky-300 border-sky-400/28',
  },
  AAVE_BOOST: {
    label: 'Aave Boost',
    pillClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  },
  AAVE_REPAY: {
    label: 'Aave Repay',
    pillClass: 'bg-rose-500/12 text-rose-300 border-rose-500/28',
  },
  STAKING_YIELD: {
    label: 'Staking výnos',
    pillClass: 'bg-teal-500/12 text-teal-300 border-teal-500/28',
  },
  LIMIT_UNFILLED: {
    label: 'Expirovaný limit (Nenaplnil)',
    pillClass: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  },
  BATCH_TRANSFER: {
    label: 'Dávkový presun',
    pillClass: 'bg-sky-400/12 text-sky-300 border-sky-400/28',
  },
  DEFI_LEVERAGE: {
    label: 'DeFi páka',
    pillClass: 'bg-purple-500/12 text-purple-300 border-purple-400/28',
  },
  POSITION_ADDED: {
    label: 'Nová pozícia (Auto-Sync)',
    pillClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  },
  REMOVAL_CONFIRMED: {
    label: 'Presun potvrdený',
    pillClass: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  },
  POSITION_REMOVED: {
    label: 'Pozícia odobratá',
    pillClass: 'bg-zinc-500/12 text-zinc-300 border-zinc-500/28',
  },
};

export function LimitsJournalScreen({
  systemState,
  market,
  cycle,
  capitulation,
  leverage,
  scoring,
  execution,
  portfolio,
  vault,
  protocolAlerts,
  latestBriefing,
  limitOrders,
  transactions,
  onOpenImportModal,
  onFillLimitOrder,
  onExpireLimitOrder,
  onUnfilledLimitOrder,
  onEditTransaction,
  onDeleteTransaction,
}: Props) {
  const [sectionTab, setSectionTab] = useState<SectionTab>('LIMITS');
  const [filter, setFilter] = useState<TxFilter>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fillPrices, setFillPrices] = useState<Record<string, string>>({});
  const [unfilledPickId, setUnfilledPickId] = useState<string | null>(null);

  const openLimits = useMemo(
    () => limitOrders.filter((l) => l.status === 'OPEN'),
    [limitOrders],
  );

  const filteredTxs = useMemo(() => {
    return transactions.filter((tx) => {
      if (filter === 'ALL') return true;
      if (filter === 'DCA') return tx.tx_type === 'BUY_DCA';
      if (filter === 'LIMIT') return tx.tx_type === 'BUY_LIMIT' || tx.tx_type === 'LIMIT_UNFILLED';
      if (filter === 'ROTATION') return tx.tx_type === 'ROTATE_TO_BTC' || tx.tx_type === 'REMOVAL_CONFIRMED' || tx.tx_type === 'POSITION_REMOVED';
      if (filter === 'VAULT') {
        return (
          tx.tx_type === 'DRIP_OUT_VAULT' ||
          tx.tx_type === 'DRIP_IN_BTC' ||
          tx.tx_type === 'VAULT_BRIDGE'
        );
      }
      if (filter === 'LEVERAGE')
        return tx.tx_type === 'AAVE_BOOST' || tx.tx_type === 'AAVE_REPAY' || tx.tx_type === 'DEFI_LEVERAGE';
      if (filter === 'YIELD') return tx.tx_type === 'STAKING_YIELD';
      if (filter === 'COLD') return tx.tx_type === 'COLD_STORAGE_MOVE' || tx.tx_type === 'BATCH_TRANSFER';
      return true;
    });
  }, [transactions, filter]);

  const handleExportCsv = () => {
    const csv = buildTransactionsCsv(transactions);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(csv, `btc-cycle-advisor-dennik-${stamp}.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportJson = () => {
    const report = buildDeterministicJsonReport({
      state: systemState,
      market,
      cycle,
      capitulation,
      scoring,
      execution,
      portfolio,
      vault,
      limitOrders,
      leverage,
      protocolAlerts,
      latestBriefing,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      JSON.stringify(report, null, 2),
      `btc-cycle-advisor-report-${stamp}.json`,
      'application/json;charset=utf-8;',
    );
  };

  const runBusy = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* CLEAN SEGMENTED VIEW FILTER (Otvorené limity / Denník transakcií) */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-[#0F131A]/85 border border-white/[0.07] backdrop-blur-md">
        <button
          type="button"
          onClick={() => setSectionTab('LIMITS')}
          className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-medium transition border ${
            sectionTab === 'LIMITS'
              ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
              : 'bg-transparent text-zinc-400 border-transparent hover:text-zinc-200'
          }`}
        >
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Otvorené limity</span>
          <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06] text-[10px] data-value">
            {openLimits.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSectionTab('JOURNAL')}
          className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-medium transition border ${
            sectionTab === 'JOURNAL'
              ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
              : 'bg-transparent text-zinc-400 border-transparent hover:text-zinc-200'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>Denník transakcií</span>
          <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06] text-[10px] data-value">
            {transactions.length}
          </span>
        </button>
      </div>

      {/* SECTION 1: OPEN 7D LIMIT ORDERS */}
      {sectionTab === 'LIMITS' && (
        <section className="obsidian-card p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
              <Clock className="w-4 h-4 text-sky-400" />
              Aktívne 7D limity ({openLimits.length})
            </h2>
            <span className="obsidian-kicker">Platnosť 7 dní</span>
          </div>

          {openLimits.length === 0 ? (
            <p className="text-xs text-zinc-400 obsidian-tile p-4 text-center">
              Žiadne otvorené 7-dňové limitné príkazy. Založíš ich jedným kliknutím na obrazovke Advisor.
            </p>
          ) : (
            <div className="space-y-3">
              {openLimits.map((order) => {
                const countdown = formatCountdownSk(order.expires_at);
                const spot = market?.payload?.assets?.[order.asset_symbol]?.price_usd ?? null;
                const priceDecimals = order.target_price_usd >= 100 ? 2 : 4;
                return (
                  <div
                    key={order.id}
                    className={`rounded-2xl border p-4 space-y-3 ${
                      countdown.expired
                        ? 'bg-rose-500/[0.07] border-rose-500/30'
                        : 'bg-[#111620] border-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <TokenLogo symbol={order.asset_symbol} size="sm" className="mt-0.5" />
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-white">{order.asset_symbol}</span>
                            <NetworkBadge network={order.network} />
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                countdown.expired
                                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                                  : 'bg-sky-400/12 text-sky-300 border-sky-400/28'
                              }`}
                            >
                              {countdown.labelSk}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 data-value">
                            Cieľ: {formatPriceUsd(order.target_price_usd)} · Spot: {formatPriceUsd(spot)} ·{' '}
                            {order.dex_venue}
                          </p>
                        </div>
                      </div>
                      <span className="text-base font-semibold text-white data-value shrink-0">
                        {formatUsd(order.order_usd, 2)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <CopyPill
                        valueToCopy={formatDotDecimal(order.order_usd, 2)}
                        label="Kopírovať sumu"
                      />
                      <CopyPill
                        valueToCopy={formatDotDecimal(order.target_price_usd, priceDecimals)}
                        label="Kopírovať cenu"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#0B0F17] border border-white/[0.06] px-3 py-2 text-[11px]">
                      <label className="flex items-center gap-2 text-zinc-300 min-w-0">
                        <span className="shrink-0">Cena vyplnenia ($):</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={fillPrices[order.id] ?? String(order.target_price_usd)}
                          onChange={(e) =>
                            setFillPrices((prev) => ({ ...prev, [order.id]: e.target.value }))
                          }
                          className="w-24 rounded-lg bg-[#111620] border border-white/[0.1] px-2 py-1 text-xs data-value text-white focus:outline-none focus:border-emerald-500/60"
                        />
                      </label>
                      <span className="text-[10px] text-emerald-400 data-value shrink-0">
                        {(() => {
                          const px = parseFlexibleNumber(
                            fillPrices[order.id] ?? String(order.target_price_usd),
                          );
                          return px > 0
                            ? `≈ ${(order.order_usd / px).toFixed(order.asset_symbol === 'BTC' ? 6 : 4)} ${order.asset_symbol}`
                            : '—';
                        })()}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => {
                          const editedPx = parseFlexibleNumber(
                            fillPrices[order.id] ?? String(order.target_price_usd),
                          );
                          void runBusy(order.id, () =>
                            onFillLimitOrder(
                              order.id,
                              Number.isFinite(editedPx) && editedPx > 0
                                ? editedPx
                                : order.target_price_usd,
                            ),
                          );
                        }}
                        className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080A] text-xs font-semibold disabled:opacity-50 transition"
                      >
                        <CheckCircle2 className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Zapísať</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => setUnfilledPickId(unfilledPickId === order.id ? null : order.id)}
                        className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold disabled:opacity-50 transition"
                      >
                        <Clock className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Nenaplnil</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => runBusy(order.id, () => onExpireLimitOrder(order.id))}
                        className="inline-flex items-center justify-center gap-1 py-2 px-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-zinc-300 text-xs font-semibold disabled:opacity-50 transition"
                      >
                        <RotateCcw className="hidden sm:block w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Zrušiť</span>
                      </button>
                    </div>
                    {unfilledPickId === order.id && (
                      <div data-testid="unfilled-picker" className="rounded-xl bg-[#0B0F17] border border-amber-500/25 p-2.5 space-y-2">
                        <p className="text-[11px] text-amber-200">
                          Kam presunúť nevyplnených {formatUsd(order.order_usd, 2)}?
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() =>
                              void runBusy(order.id, async () => {
                                await onUnfilledLimitOrder(order.id, 'NEXT_WEEK');
                                setUnfilledPickId(null);
                              })
                            }
                            className="py-2 px-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-medium"
                          >
                            Ďalší týždeň
                          </button>
                          <button
                            type="button"
                            disabled={busyId === order.id}
                            onClick={() =>
                              void runBusy(order.id, async () => {
                                await onUnfilledLimitOrder(order.id, 'RESERVE');
                                setUnfilledPickId(null);
                              })
                            }
                            className="py-2 px-2 rounded-lg bg-white/[0.05] border border-white/[0.12] text-zinc-200 text-xs font-medium"
                          >
                            Do rezervy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: TRANSACTIONS JOURNAL + IMPORT / EXPORT */}
      {sectionTab === 'JOURNAL' && (
        <section className="obsidian-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-400" />
              Denník transakcií ({filteredTxs.length})
            </h2>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={onOpenImportModal}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#111620] hover:bg-white/[0.06] border border-white/[0.08] text-purple-300 text-[11px] font-medium transition"
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV / JSON
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/28 text-emerald-300 text-[11px] font-medium transition"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-sky-400/10 hover:bg-sky-400/18 border border-sky-400/25 text-sky-300 text-[11px] font-medium transition"
              >
                <FileJson className="w-3.5 h-3.5" />
                Export JSON
              </button>
            </div>
          </div>

          {/* Filter chips */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['ALL', 'Všetky'],
                ['DCA', 'DCA'],
                ['LIMIT', 'Limity'],
                ['ROTATION', 'Rotácie'],
                ['LEVERAGE', 'Aave Páka'],
                ['YIELD', 'Staking'],
                ['VAULT', 'Trezor'],
                ['COLD', 'Cold Storage'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition ${
                  filter === key
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                    : 'bg-[#111620] text-zinc-400 border-white/[0.06] hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredTxs.length === 0 ? (
            <p className="text-xs text-zinc-400 obsidian-tile p-4 text-center">
              Zatiaľ neboli zapísané žiadne transakcie pre zvolený filter.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.05] rounded-xl bg-[#111620] border border-white/[0.05] overflow-hidden">
              {filteredTxs.map((tx) => {
                const meta = TX_TYPE_META[tx.tx_type] ?? {
                  label: tx.tx_type,
                  pillClass: 'bg-white/[0.06] text-zinc-300 border-white/[0.1]',
                };
                return (
                  <div
                    key={tx.id}
                    className="p-3.5 hover:bg-white/[0.02] transition space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <TokenLogo symbol={tx.asset_symbol} size="sm" className="mt-0.5" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-white">{tx.asset_symbol}</span>
                            <span
                              className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${meta.pillClass}`}
                            >
                              {meta.label}
                            </span>
                          </div>
                          <p className="text-[10px] text-zinc-500 data-value mt-1">
                            {formatDateSk(tx.created_at)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="text-right">
                          <p className="text-xs font-semibold text-white data-value">
                            {formatUsd(tx.total_usd, 2)}
                          </p>
                          <p className="text-[10px] text-zinc-400 data-value mt-0.5">
                            {tx.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 6 })} ks @{' '}
                            {formatPriceUsd(tx.price_usd)}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label="Upraviť transakciu"
                          onClick={() => onEditTransaction(tx)}
                          className="p-1.5 rounded-lg bg-[#0B0F17] hover:bg-sky-400/15 border border-white/[0.06] text-zinc-400 hover:text-sky-300 transition"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Zmazať transakciu"
                          disabled={busyId === tx.id}
                          onClick={() => runBusy(tx.id, () => onDeleteTransaction(tx.id))}
                          className="p-1.5 rounded-lg bg-[#0B0F17] hover:bg-rose-500/15 border border-white/[0.06] text-zinc-400 hover:text-rose-300 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {(tx.note || tx.benchmark_btc_qty > 0) && (
                      <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500 pt-1.5 border-t border-white/[0.04] flex-wrap">
                        <span className="truncate">{tx.note ?? ''}</span>
                        {tx.benchmark_btc_qty > 0 && (
                          <span className="data-value text-emerald-400/90 shrink-0">
                            Benchmark: +{tx.benchmark_btc_qty.toFixed(6)} BTC
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
