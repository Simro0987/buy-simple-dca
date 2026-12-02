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
  onEditTransaction: (tx: AdvisorTransaction) => void;
  onDeleteTransaction: (txId: string) => Promise<void>;
}

type TxFilter = 'ALL' | 'DCA' | 'LIMIT' | 'ROTATION' | 'VAULT' | 'LEVERAGE' | 'YIELD' | 'COLD';

const TX_TYPE_LABELS: Record<AdvisorTransaction['tx_type'], string> = {
  BUY_DCA: 'DCA Market',
  BUY_LIMIT: '7D Limit',
  ROTATE_TO_BTC: 'Rotácia → BTC',
  DRIP_OUT_VAULT: 'Odliv → Trezor',
  DRIP_IN_BTC: 'Prítok → WBTC',
  VAULT_BRIDGE: 'Solana Bridge',
  COLD_STORAGE_MOVE: 'Cold Storage',
  AAVE_BOOST: 'Aave Boost',
  AAVE_REPAY: 'Aave Repay',
  STAKING_YIELD: 'Staking výnos',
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
  onEditTransaction,
  onDeleteTransaction,
}: Props) {
  const [filter, setFilter] = useState<TxFilter>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [fillPrices, setFillPrices] = useState<Record<string, string>>({});

  const openLimits = useMemo(
    () => limitOrders.filter((l) => l.status === 'OPEN'),
    [limitOrders],
  );

  const filteredTxs = useMemo(() => {
    return transactions.filter((tx) => {
      if (filter === 'ALL') return true;
      if (filter === 'DCA') return tx.tx_type === 'BUY_DCA';
      if (filter === 'LIMIT') return tx.tx_type === 'BUY_LIMIT';
      if (filter === 'ROTATION') return tx.tx_type === 'ROTATE_TO_BTC';
      if (filter === 'VAULT') {
        return tx.tx_type === 'DRIP_OUT_VAULT' || tx.tx_type === 'DRIP_IN_BTC' || tx.tx_type === 'VAULT_BRIDGE';
      }
      if (filter === 'LEVERAGE') return tx.tx_type === 'AAVE_BOOST' || tx.tx_type === 'AAVE_REPAY';
      if (filter === 'YIELD') return tx.tx_type === 'STAKING_YIELD';
      if (filter === 'COLD') return tx.tx_type === 'COLD_STORAGE_MOVE';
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
    <div className="space-y-4">
      {/* SECTION 1: ACTIVE 7D LIMIT ORDERS */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-sky-400" />
            Aktívne 7D limity ({openLimits.length})
          </h2>
          <span className="text-[11px] text-zinc-400">Platnosť 7 dní</span>
        </div>

        {openLimits.length === 0 ? (
          <p className="text-xs text-zinc-400 rounded-xl bg-white/[0.02] border border-white/10 p-3">
            Žiadne otvorené 7-dňové limitné príkazy. Založíš ich jedným kliknutím na obrazovke Advisor.
          </p>
        ) : (
          <div className="space-y-2.5">
            {openLimits.map((order) => {
              const countdown = formatCountdownSk(order.expires_at);
              const spot = market?.payload?.assets?.[order.asset_symbol]?.price_usd ?? null;
              return (
                <div
                  key={order.id}
                  className={`rounded-xl border p-3 space-y-2.5 ${
                    countdown.expired
                      ? 'bg-orange-500/10 border-orange-500/40'
                      : 'bg-white/[0.03] border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-white">{order.asset_symbol}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                          {order.network}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            countdown.expired
                              ? 'bg-orange-500/25 text-orange-200 border border-orange-400/50'
                              : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                          }`}
                        >
                          {countdown.labelSk}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 data-value">
                        Cieľ: {formatPriceUsd(order.target_price_usd)} · Spot: {formatPriceUsd(spot)} ·{' '}
                        {order.dex_venue}
                      </p>
                    </div>
                    <span className="text-sm font-bold text-sky-300 data-value shrink-0">
                      {formatUsd(order.order_usd, 2)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-[11px]">
                    <label className="flex items-center gap-1.5 text-zinc-300 min-w-0">
                      <span className="shrink-0">Cena vyplnenia ($):</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={fillPrices[order.id] ?? String(order.target_price_usd)}
                        onChange={(e) =>
                          setFillPrices((prev) => ({ ...prev, [order.id]: e.target.value }))
                        }
                        className="w-24 rounded-md bg-white/5 border border-white/15 px-2 py-0.5 text-xs data-value text-white focus:outline-none focus:border-emerald-400"
                      />
                    </label>
                    <span className="text-[10px] text-emerald-300 data-value shrink-0">
                      {(() => {
                        const px = parseFlexibleNumber(fillPrices[order.id] ?? String(order.target_price_usd));
                        return px > 0
                          ? `≈ ${(order.order_usd / px).toFixed(order.asset_symbol === 'BTC' ? 6 : 4)} ${order.asset_symbol}`
                          : '—';
                      })()}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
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
                            Number.isFinite(editedPx) && editedPx > 0 ? editedPx : order.target_price_usd,
                          ),
                        );
                      }}
                      className="inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Zapísať Limit</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => runBusy(order.id, () => onExpireLimitOrder(order.id))}
                      className="inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Expirovalo → rezerva</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: TRANSACTIONS JOURNAL + CSV / JSON EXPORTS */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-emerald-400" />
            Denník transakcií ({filteredTxs.length})
          </h2>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={onOpenImportModal}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/35 text-purple-200 text-[11px] font-semibold"
            >
              <Upload className="w-3.5 h-3.5" />
              Import CSV / JSON
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-[11px] font-semibold"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-200 text-[11px] font-semibold"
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
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                filter === key
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-white/5 text-zinc-400 border-white/10 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredTxs.length === 0 ? (
          <p className="text-xs text-zinc-400 rounded-xl bg-white/[0.02] border border-white/10 p-3">
            Zatiaľ neboli zapísané žiadne transakcie pre zvolený filter.
          </p>
        ) : (
          <div className="space-y-2">
            {filteredTxs.map((tx) => (
              <div
                key={tx.id}
                className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-white">{tx.asset_symbol}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                        {TX_TYPE_LABELS[tx.tx_type] ?? tx.tx_type}
                      </span>
                    </div>
                    <p className="text-[10px] text-zinc-400 mt-0.5">{formatDateSk(tx.created_at)}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-right">
                      <p className="text-xs font-bold text-white data-value">
                        {formatUsd(tx.total_usd, 2)}
                      </p>
                      <p className="text-[10px] text-zinc-400 data-value">
                        {tx.quantity.toLocaleString('sk-SK', { maximumFractionDigits: 6 })} ks @{' '}
                        {formatPriceUsd(tx.price_usd)}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Upraviť transakciu"
                      onClick={() => onEditTransaction(tx)}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-sky-500/20 text-zinc-400 hover:text-sky-300"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Zmazať transakciu"
                      disabled={busyId === tx.id}
                      onClick={() => runBusy(tx.id, () => onDeleteTransaction(tx.id))}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-zinc-400 hover:text-red-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {(tx.note || tx.benchmark_btc_qty > 0) && (
                  <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 pt-1 border-t border-white/5 flex-wrap">
                    <span className="truncate">{tx.note ?? ''}</span>
                    {tx.benchmark_btc_qty > 0 && (
                      <span className="data-value text-emerald-300/90 shrink-0">
                        Benchmark: +{tx.benchmark_btc_qty.toFixed(6)} BTC
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
