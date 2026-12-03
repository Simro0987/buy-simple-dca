import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HardDrive,
  Landmark,
  Lock,
  Pencil,
  PieChart as PieChartIcon,
  PlusCircle,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AdvisorSymbol,
  AdvisorTransaction,
  MarketCache,
} from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { BenchmarkTimeSeriesPoint, PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';
import type { NetWorthVsInvestedPoint } from '@/hooks/useAdvisorState';
import type { PortfolioDriftItem, UserWalletRow, WalletDriftSummary } from '@/lib/walletSync';
import type { AaveLeverageModalDraft } from '@/components/advisor/AaveLeverageModal';
import {
  computeAssetCardAnalytics,
  computeBasketDonutData,
  computePortfolioPnlSummary,
  computeSmartVsPlainDca,
  computeWbtcRiskAndContrarianCheck,
  filterSeriesByTimeframe,
  type ChartTimeframe,
} from '@/lib/portfolioAnalytics';
import { formatBtc, formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, formatDotDecimal, NetworkBadge } from '@/components/advisor/TerminalPrimitives';

interface Props {
  market: MarketCache | null;
  cycle: CycleEvaluationResult;
  portfolio: PortfolioAndRotationResult;
  vault: VaultEngineResult;
  capitulation: CapitulationEngineResult;
  leverage: DefiSaverLeverageResult;
  transactions: AdvisorTransaction[];
  activeDcaSymbols: AdvisorSymbol[];
  benchmarkSeries: BenchmarkTimeSeriesPoint[];
  netWorthVsInvestedSeries: NetWorthVsInvestedPoint[];
  btcPriceUsd: number;
  userWallets: UserWalletRow[];
  syncingWallets: boolean;
  walletDrift: WalletDriftSummary;
  onSyncWallets: () => Promise<unknown>;
  onApplyLiveDefiSaver: () => Promise<void>;
  onReconcileDriftItem: (item: PortfolioDriftItem) => Promise<void>;
  onOpenSettings: () => void;
  onOpenManualEntry: () => void;
  onOpenImportModal: () => void;
  onOpenAaveModal: (draft: AaveLeverageModalDraft) => void;
  onOpenStakingModal: (symbol: AdvisorSymbol) => void;
  onConfirmColdStorageMove: (btcAmount: number) => Promise<void>;
  onRecordRotation: (params: {
    fromSymbol: PortfolioAndRotationResult['rotationTriggers'][number]['asset']['symbol'];
    rotateQty: number;
    rotateUsd: number;
    targetSymbol: 'BTC' | 'sUSDS';
  }) => Promise<void>;
}

const STAKING_YIELD_SYMBOLS = new Set<AdvisorSymbol>(['wstETH', 'SOL', 'HYPE']);
const TIMEFRAMES: ChartTimeframe[] = ['1W', '1M', '3M', '1Y', 'ALL'];

function formatQtyCompact(symbol: string, qty: number): string {
  const decimals = symbol === 'BTC' || symbol === 'WBTC' ? 6 : 4;
  return qty.toLocaleString('sk-SK', { maximumFractionDigits: decimals });
}

export function PortfolioScreen({
  market,
  cycle,
  portfolio,
  vault,
  capitulation,
  leverage,
  transactions,
  activeDcaSymbols,
  benchmarkSeries,
  netWorthVsInvestedSeries,
  btcPriceUsd,
  userWallets,
  syncingWallets,
  walletDrift,
  onSyncWallets,
  onApplyLiveDefiSaver,
  onReconcileDriftItem,
  onOpenSettings,
  onOpenManualEntry,
  onOpenImportModal,
  onOpenAaveModal,
  onOpenStakingModal,
  onConfirmColdStorageMove,
  onRecordRotation,
}: Props) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('ALL');
  const [openBreakdown, setOpenBreakdown] = useState<Record<string, boolean>>({});
  const [openFiveFactor, setOpenFiveFactor] = useState<Record<string, boolean>>({});

  const { benchmark, custody, rotationTriggers, dcaHoldings } = portfolio;
  const stress = capitulation.aaveStressTest;

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const pnl = useMemo(
    () => computePortfolioPnlSummary({ portfolio, vault, transactions, market }),
    [portfolio, vault, transactions, market],
  );

  const basketDonut = useMemo(
    () => computeBasketDonutData({ portfolio, vault }),
    [portfolio, vault],
  );
  const hasDonutData = basketDonut.some((s) => s.usd > 0);

  const filteredNetWorthSeries = useMemo(
    () => filterSeriesByTimeframe(netWorthVsInvestedSeries, timeframe),
    [netWorthVsInvestedSeries, timeframe],
  );

  const wbtcRisk = useMemo(
    () => computeWbtcRiskAndContrarianCheck({ market, cycle, leverage }),
    [market, cycle, leverage],
  );

  const smartVsPlain = useMemo(
    () =>
      computeSmartVsPlainDca({
        transactions,
        market,
        portfolio,
        activeSymbols: activeDcaSymbols,
      }),
    [transactions, market, portfolio, activeDcaSymbols],
  );

  const alphaPositive = benchmark.alphaBtc >= 0;
  const liveDefiSaver = walletDrift.latestDefiSaver;

  // Compact DeFi Saver & Páka (Arbitrum One) live telemetry derived strictly from synced wallet / leverage engine
  const defiWbtcCollateral =
    liveDefiSaver && liveDefiSaver.aave_wbtc_collateral > 0
      ? liveDefiSaver.aave_wbtc_collateral
      : leverage.equity.defiCollateralWbtc;
  const defiWbtcUsd = defiWbtcCollateral * btcPriceUsd;
  const defiDebtUsdc =
    liveDefiSaver && (liveDefiSaver.aave_usdc_debt > 0 || liveDefiSaver.aave_wbtc_collateral > 0)
      ? liveDefiSaver.aave_usdc_debt
      : leverage.equity.defiDebtUsdc;
  const defiLtvPct =
    liveDefiSaver && liveDefiSaver.aave_ltv_pct > 0
      ? liveDefiSaver.aave_ltv_pct
      : leverage.currentLtvPct;
  const defiRatioPct =
    defiLtvPct > 0 ? (100 / defiLtvPct) * 100 : leverage.currentRatioPct;
  const defiHealthFactor =
    liveDefiSaver && liveDefiSaver.aave_health_factor !== null
      ? liveDefiSaver.aave_health_factor
      : leverage.currentHealthFactor;
  const defiBorrowApy = leverage.aaveUsdcBorrowApy;
  const defiHighApy = defiBorrowApy !== null && defiBorrowApy > 10;

  const isRepayRecommended =
    leverage.rebalance.action === 'REPAY_FULL' ||
    leverage.rebalance.action === 'REPAY_PARTIAL' ||
    (leverage.targetLtvPct > 0 && defiLtvPct > leverage.targetLtvPct);
  const supplyWbtcCopyVal =
    leverage.rebalance.estimatedWbtcDelta > 0
      ? leverage.rebalance.estimatedWbtcDelta
      : defiWbtcCollateral;
  const actionUsdcCopyVal =
    leverage.rebalance.actionUsdc > 0
      ? leverage.rebalance.actionUsdc
      : isRepayRecommended
        ? Math.max(0, defiDebtUsdc - defiWbtcUsd * (leverage.targetLtvPct / 100))
        : 0;
  const ltvGaugePct = Math.min(100, Math.max(0, (defiLtvPct / 50) * 100));
  const ltvGaugeTone =
    defiLtvPct >= 33
      ? 'bg-rose-500'
      : defiLtvPct >= 25
        ? 'bg-amber-400'
        : 'bg-emerald-500';

  return (
    <div className="space-y-4">
      {/* ON-CHAIN VS. LEDGER DRIFT RECONCILIATION BANNER */}
      {walletDrift.drifts.length > 0 && (
        <section
          data-testid="wallet-drift-banner"
          className="obsidian-card border-sky-500/30 bg-sky-500/[0.06] p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 className="text-xs font-semibold text-sky-200">
                On-Chain vs. Denník — zistený rozdiel ({walletDrift.drifts.length})
              </h2>
            </div>
            <button
              type="button"
              disabled={syncingWallets}
              onClick={() => void onSyncWallets()}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-sky-500/15 border border-white/10 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${syncingWallets ? 'animate-spin' : ''}`} />
              {syncingWallets ? 'Synchronizujem…' : 'Znovu zosynchronizovať'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {walletDrift.drifts.map((item) => {
              const key = `drift-${item.symbol}`;
              const diffPositive = item.diffQty > 0;
              return (
                <div
                  key={item.symbol}
                  className="obsidian-tile p-3 flex items-center justify-between gap-3 flex-wrap"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-white">{item.symbol}</span>
                      <span
                        className={`text-[10px] font-medium data-value px-1.5 py-0.5 rounded-full border ${
                          diffPositive
                            ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        {diffPositive ? '+' : ''}
                        {formatQtyCompact(item.symbol, item.diffQty)} ({formatUsd(item.diffUsd, 0)})
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 data-value">
                      On-chain: <strong className="text-zinc-100">{formatQtyCompact(item.symbol, item.onChainQty)}</strong>
                      {' · '}
                      Denník: <strong className="text-zinc-300">{formatQtyCompact(item.symbol, item.ledgerQty)}</strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyKey === key}
                    onClick={() => runBusy(key, () => onReconcileDriftItem(item))}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 transition disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {busyKey === key ? 'Dorovnávam…' : 'Dorovnať rozdiel'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* BENTO ROW 1: 4-METRIC PnL HEADER + BASKET DONUT CHART */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* LEFT (8 COLS): 4-METRIC PnL KPI GRID + ACTION BAR */}
        <section
          data-testid="portfolio-pnl-header"
          className="lg:col-span-8 obsidian-card relative overflow-hidden p-4 sm:p-5 space-y-4"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-emerald-500/[0.08] via-indigo-500/[0.03] to-transparent"
          />

          <div className="relative flex items-center justify-between gap-2 flex-wrap">
            <div>
              <p className="obsidian-kicker">Portfólio PnL · Arbitrum One &amp; Solana</p>
              <p className="text-xs text-zinc-400 mt-0.5 data-value">
                {formatBtc(benchmark.totalDcaBtc, 6)} čisté DCA · Alfa vs 100 % BTC:{' '}
                <strong className={alphaPositive ? 'text-emerald-400' : 'text-rose-400'}>
                  {benchmark.hasBenchmarkData ? formatPct(benchmark.alphaPct, 1, true) : '—'}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <NetworkBadge network="ARBITRUM" />
              <NetworkBadge network="SOLANA" />
            </div>
          </div>

          {/* 2x2 PnL KPI Grid */}
          <div className="relative grid grid-cols-2 gap-2.5">
            <div data-testid="kpi-hodnota" className="obsidian-tile p-3.5 space-y-1">
              <p className="obsidian-kicker">Hodnota</p>
              <p className="text-xl sm:text-2xl font-semibold text-white data-value tracking-tight">
                {formatUsd(pnl.totalValueUsd, 2)}
              </p>
              <p className="text-[11px] text-zinc-400 data-value">
                Stakované / kolaterál: {formatUsd(pnl.stakedOrCollateralUsd, 0)}
              </p>
            </div>

            <div data-testid="kpi-vlozeny-kapital" className="obsidian-tile p-3.5 space-y-1">
              <p className="obsidian-kicker">Vložený kapitál</p>
              <p className="text-xl sm:text-2xl font-semibold text-white data-value tracking-tight">
                {formatUsd(pnl.investedCapitalUsd, 2)}
              </p>
              <p className="text-[11px] text-zinc-400 data-value">
                Aktívnych pozícií: {pnl.activePositionsCount}
              </p>
            </div>

            <div data-testid="kpi-nerealizovane-pnl" className="obsidian-tile p-3.5 space-y-1">
              <p className="obsidian-kicker">Nerealizované PnL</p>
              <p
                className={`text-lg sm:text-xl font-semibold data-value tracking-tight ${
                  pnl.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {pnl.unrealizedPnlUsd >= 0 ? '+' : ''}
                {formatUsd(pnl.unrealizedPnlUsd, 2)}{' '}
                <span className="text-xs font-medium">
                  ({formatPct(pnl.unrealizedPnlPct, 1, true)})
                </span>
              </p>
              <p className="text-[10px] text-zinc-400 data-value leading-snug">
                Cenový pohyb: {formatUsd(pnl.priceMovementPnlUsd, 0)} · Staking výnos:{' '}
                <span className="text-teal-300">{formatUsd(pnl.stakingYieldPnlUsd, 0)}</span>
              </p>
            </div>

            <div data-testid="kpi-vybrane-zisky" className="obsidian-tile p-3.5 space-y-1">
              <p className="obsidian-kicker">Vybrané zisky (Realized)</p>
              <p className="text-lg sm:text-xl font-semibold text-amber-300 data-value tracking-tight">
                {formatUsd(pnl.realizedProfitUsd, 2)}
              </p>
              <p className="text-[10px] text-zinc-400 leading-snug">
                Kumulatívne z rotácií a Skim &amp; Lock
              </p>
            </div>
          </div>

          {/* Action Bar */}
          <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              type="button"
              onClick={onOpenManualEntry}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold transition"
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">+ Zapísať tokeny</span>
            </button>
            <button
              type="button"
              onClick={onOpenImportModal}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-sky-300 text-xs font-medium transition"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Import CSV / JSON</span>
            </button>
            <button
              type="button"
              disabled={syncingWallets || userWallets.length === 0}
              onClick={() => void onSyncWallets()}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white/[0.04] hover:bg-indigo-500/15 border border-white/[0.08] text-indigo-300 text-xs font-medium transition disabled:opacity-45"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingWallets ? 'animate-spin' : ''}`} />
              <span className="truncate">
                {syncingWallets
                  ? 'Sync…'
                  : userWallets.length > 0
                    ? `Sync (${userWallets.length})`
                    : 'Peňaženky (0)'}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-200 text-xs font-medium transition"
            >
              <Settings2 className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
              <span className="truncate">Nastavenia &amp; Vault</span>
            </button>
          </div>
        </section>

        {/* RIGHT (4 COLS): BASKET DONUT CHART (GRAF ROZLOŽENIA) */}
        <section
          data-testid="basket-donut-card"
          className="lg:col-span-4 obsidian-card p-4 sm:p-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-100 flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-emerald-400 shrink-0" />
              Graf rozloženia
            </h2>
            <span className="text-[10px] text-zinc-400 data-value">4 koše</span>
          </div>

          <div className="h-40 w-full flex items-center justify-center">
            {hasDonutData ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={basketDonut.filter((d) => d.usd > 0)}
                    dataKey="usd"
                    nameKey="labelSk"
                    cx="50%"
                    cy="50%"
                    innerRadius={42}
                    outerRadius={66}
                    paddingAngle={2}
                  >
                    {basketDonut
                      .filter((d) => d.usd > 0)
                      .map((slice) => (
                        <Cell key={slice.key} fill={slice.color} stroke="rgba(5,8,17,0.8)" />
                      ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#080C17',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '12px',
                      fontSize: '11px',
                      color: '#F4F4F5',
                    }}
                    formatter={(val: number) => [formatUsd(Number(val), 2), 'Hodnota']}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 text-center px-3">
                Donut graf rozloženia sa vykreslí hneď po prvom zapísanom nákupe alebo synchronizácii peňaženky.
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px] data-value">
            {basketDonut.map((slice) => (
              <div
                key={slice.key}
                className="rounded-lg bg-[#111620] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between gap-1.5"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="truncate text-zinc-300 font-sans text-[10px]">{slice.labelSk}</span>
                </span>
                <span className="text-white font-semibold shrink-0">{slice.pct.toFixed(0)}%</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* BENTO ROW 2: CHARTS WITH TIMEFRAME SELECTOR + SMART VS PLAIN DCA + WBTC RISK CHECK */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT (8 COLS): NET WORTH / 100% BTC CHARTS + TIMEFRAME PILLS + SMART VS PLAIN DCA */}
        <section className="lg:col-span-8 obsidian-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-medium text-zinc-100">Vývoj portfólia &amp; Benchmarky</h2>
            <div
              data-testid="chart-timeframe-selector"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111620] border border-white/[0.06]"
            >
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold data-value transition ${
                    timeframe === tf
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {/* CHART 1: Celková hodnota vs. Vložený kapitál */}
            <div
              data-testid="net-worth-vs-invested-chart"
              className="obsidian-tile p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-medium text-zinc-100">
                  Celková hodnota vs. Vložený kapitál
                </p>
                <div className="flex items-center gap-2.5 text-[10px] text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    Hodnota
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-indigo-400" />
                    Vložené
                  </span>
                </div>
              </div>
              {filteredNetWorthSeries.length < 2 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  Graf hodnoty vs. vloženého kapitálu sa vykreslí po aspoň 2 zapísaných DCA nákupoch.
                </p>
              ) : (
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={filteredNetWorthSeries}
                      margin={{ top: 8, right: 6, left: -10, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="bentoNetWorthWash" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10B981" stopOpacity={0.14} />
                          <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.045)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#71717A', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fill: '#71717A', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => `$${Math.round(Number(v) / 1000)}k`}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#080C17',
                          border: '1px solid rgba(255,255,255,0.1)',
                          borderRadius: '12px',
                          fontSize: '11px',
                          color: '#F4F4F5',
                        }}
                        formatter={(val: number, name: string) => [
                          formatUsd(Number(val), 2),
                          name === 'netWorthUsd' ? 'Celková hodnota' : 'Vložený kapitál',
                        ]}
                      />
                      <Line type="monotone" dataKey="investedUsd" stroke="#818CF8" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                      <Area type="monotone" dataKey="netWorthUsd" stroke="#10B981" strokeWidth={2} fill="url(#bentoNetWorthWash)" dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* CHART 2: 100 % BTC Benchmark Alpha */}
            <div className="obsidian-tile p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-medium text-zinc-100">100 % BTC Benchmark (Alfa)</p>
                <span className="text-[10px] data-value text-zinc-400">
                  Tieň: {benchmark.hasBenchmarkData ? formatBtc(benchmark.benchmarkBtc, 6) : '0 BTC'}
                </span>
              </div>
              {benchmarkSeries.length < 2 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  Graf Alfy v BTC sa vykreslí automaticky po zapísaní aspoň 2 reálnych DCA nákupov.
                </p>
              ) : (
                <div className="h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={benchmarkSeries}
                      margin={{ top: 8, right: 6, left: -14, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="obsidianAlphaFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10B981" stopOpacity={0.14} />
                          <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.045)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#71717A', fontSize: 10 }} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fill: '#71717A', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => Number(v).toFixed(3)}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#080C17',
                          border: '1px solid rgba(255,255,255,0.1)',
                          borderRadius: '12px',
                          fontSize: '11px',
                          color: '#F4F4F5',
                        }}
                        formatter={(val: number, name: string) => [
                          `${Number(val).toFixed(6)} BTC`,
                          name === 'systemBtc' ? 'Tvoj systém (čisté BTC)' : '100 % BTC DCA',
                        ]}
                      />
                      <Area type="monotone" dataKey="systemBtc" stroke="#10B981" strokeWidth={2} fill="url(#obsidianAlphaFill)" dot={false} />
                      <Line type="monotone" dataKey="benchmarkBtc" stroke="#F59E0B" strokeWidth={2} strokeDasharray="4 4" dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* SMART DCA VS PLAIN DCA COMPARISON STRIP */}
          <div
            data-testid="smart-vs-plain-dca-card"
            className="obsidian-tile p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Smart DCA vs. Plain DCA
              </p>
              <p className="text-[11px] text-zinc-400">
                {smartVsPlain.hasData
                  ? `Porovnanie po ${smartVsPlain.weeklyRecordsCount} nákupných dňoch (vložené ${formatUsd(smartVsPlain.totalInvestedUsd, 0)}).`
                  : 'Aktivuje sa automaticky po zapísaní aspoň 1 týždenného DCA nákupu.'}
              </p>
            </div>
            {smartVsPlain.hasData && (
              <div className="flex items-center gap-3 text-xs data-value shrink-0 flex-wrap">
                <div>
                  <span className="text-[10px] text-zinc-400 block">Smart DCA</span>
                  <strong className="text-white">{formatUsd(smartVsPlain.smartDcaValueUsd, 0)}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-zinc-400 block">Plain DCA</span>
                  <strong className="text-zinc-300">{formatUsd(smartVsPlain.plainDcaValueUsd, 0)}</strong>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                    smartVsPlain.smartAdvantageUsd >= 0
                      ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/12 text-rose-300 border-rose-500/30'
                  }`}
                >
                  {smartVsPlain.smartAdvantageUsd >= 0 ? '+' : ''}
                  {formatUsd(smartVsPlain.smartAdvantageUsd, 0)} (
                  {formatPct(smartVsPlain.smartAdvantagePct, 1, true)})
                </span>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT (4 COLS): WBTC RISK CHECK & CONTRARIAN CHECK */}
        <section
          data-testid="wbtc-risk-check-card"
          className="lg:col-span-4 obsidian-card p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              WBTC Risk &amp; Contrarian Check
            </h2>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                wbtcRisk.pegWarning
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                  : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
              }`}
            >
              {wbtcRisk.pegWarning ? 'PEG POZOR' : 'PEG OK'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="obsidian-tile p-3 space-y-0.5">
              <p className="obsidian-kicker">WBTC / BTC Peg 1:1</p>
              <p
                className={`font-semibold data-value ${
                  wbtcRisk.pegWarning ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {wbtcRisk.pegLabelSk}
              </p>
            </div>
            <div className="obsidian-tile p-3 space-y-0.5">
              <p className="obsidian-kicker">Arbitrum Canonical Bridge</p>
              <p className="text-zinc-200">{wbtcRisk.bridgeStatusSk}</p>
            </div>
            <div className="obsidian-tile p-3 space-y-0.5">
              <p className="obsidian-kicker">ATR Volatilita</p>
              <p className="text-zinc-200">{wbtcRisk.atrStatusSk}</p>
            </div>
          </div>

          <div className="rounded-xl bg-amber-500/[0.08] border border-amber-500/25 p-3 text-[11px] text-amber-100/90 leading-relaxed">
            {wbtcRisk.contrarianPromptSk}
          </div>
        </section>
      </div>

      {/* BENTO ROW 3: COMPACT DEFI SAVER & PÁKA (ARBITRUM ONE) */}
      <section
        data-testid="defi-saver-simple-card"
        className="obsidian-card p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Landmark className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-medium text-zinc-100">
              DeFi Saver &amp; Páka (Arbitrum One)
            </h2>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <NetworkBadge network="ARBITRUM" />
            <button
              type="button"
              onClick={() =>
                onOpenAaveModal({
                  action: isRepayRecommended ? 'REPAY' : 'BOOST',
                  defaultUsdc: Number(actionUsdcCopyVal.toFixed(2)),
                  defaultWbtc: Number(supplyWbtcCopyVal.toFixed(6)),
                  btcPriceUsd,
                })
              }
              className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] font-medium text-zinc-200 transition"
            >
              Zapísať akciu
            </button>
          </div>
        </div>

        {/* 1. Compact 2x2 Telemetry Grid */}
        <div
          data-testid="defi-saver-telemetry-grid"
          className="grid grid-cols-2 gap-2.5"
        >
          <div className="obsidian-tile p-3 space-y-0.5 min-w-0">
            <p className="obsidian-kicker text-amber-400/90">Kolaterál (WBTC)</p>
            <p className="text-sm sm:text-base font-bold text-white data-value truncate">
              {formatDotDecimal(defiWbtcCollateral, 6)} WBTC
            </p>
            <p className="text-[11px] text-zinc-400 data-value">
              {formatUsd(defiWbtcUsd, 0)}
            </p>
          </div>

          <div className="obsidian-tile p-3 space-y-0.5 min-w-0">
            <p className="obsidian-kicker text-rose-400/90">Dlh (USDC)</p>
            <p className="text-sm sm:text-base font-bold text-white data-value truncate">
              {formatUsd(defiDebtUsdc, 2)}
            </p>
            <p className="text-[11px] text-zinc-400 truncate">
              {liveDefiSaver ? 'Živý DeFi Saver stav' : 'Podľa denníka'}
            </p>
          </div>

          <div
            data-testid="ltv-health-gauge"
            className="obsidian-tile p-3 space-y-1.5 min-w-0"
          >
            <div className="flex items-center justify-between gap-1">
              <p className="obsidian-kicker truncate">Aktuálne LTV / Ratio</p>
              <span className="text-[10px] font-semibold text-zinc-300 data-value shrink-0">
                HF {defiHealthFactor !== null ? defiHealthFactor.toFixed(2) : '∞'}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-1 flex-wrap">
              <span className="text-sm sm:text-base font-bold text-white data-value">
                {defiLtvPct.toFixed(1)} %
              </span>
              <span className="text-[10px] text-zinc-400 data-value">
                {defiRatioPct !== null ? `${defiRatioPct.toFixed(0)} %` : '∞'}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden border border-white/[0.06]">
              <div
                className={`h-full rounded-full transition-all ${ltvGaugeTone}`}
                style={{ width: `${ltvGaugePct}%` }}
              />
            </div>
          </div>

          <div className="obsidian-tile p-3 space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-1 flex-wrap">
              <p className="obsidian-kicker truncate">Aave V3 Borrow APY</p>
              <span
                className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full border shrink-0 ${
                  defiHighApy
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                    : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {defiHighApy ? '> 10 %' : '≤ 10 %'}
              </span>
            </div>
            <p
              className={`text-sm sm:text-base font-bold data-value ${
                defiHighApy ? 'text-rose-300' : 'text-emerald-300'
              }`}
            >
              {defiBorrowApy !== null ? `${defiBorrowApy.toFixed(2)} %` : 'N/A'}
            </p>
            <p className="text-[10px] text-zinc-400 truncate">
              Arbitrum One · USDC
            </p>
          </div>
        </div>

        {/* 2. Simple Action Row (1-Click Dot-Decimal Copy + Apply Live DeFi Saver Data) */}
        <div
          data-testid="defi-saver-actions"
          className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
        >
          <div className="rounded-xl bg-[#111620] border border-white/[0.07] p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-zinc-400">Supply WBTC</p>
              <p className="text-sm font-semibold text-white data-value truncate">
                {formatDotDecimal(supplyWbtcCopyVal, 6)} WBTC
              </p>
            </div>
            <CopyPill
              size="sm"
              label="Kopírovať"
              valueToCopy={formatDotDecimal(supplyWbtcCopyVal, 6)}
              ariaLabel="Kopírovať Supply WBTC"
            />
          </div>

          <div className="rounded-xl bg-[#111620] border border-white/[0.07] p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-zinc-400">
                {isRepayRecommended ? 'Repay USDC' : 'Borrow / Boost USDC'}
              </p>
              <p className="text-sm font-semibold text-white data-value truncate">
                {formatDotDecimal(actionUsdcCopyVal, 2)} USDC
              </p>
            </div>
            <CopyPill
              size="sm"
              label="Kopírovať"
              valueToCopy={formatDotDecimal(actionUsdcCopyVal, 2)}
              ariaLabel={isRepayRecommended ? 'Kopírovať Repay USDC' : 'Kopírovať Borrow / Boost USDC'}
            />
          </div>
        </div>

        {liveDefiSaver && (
          <div
            data-testid="live-defi-saver-sync"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-sky-500/[0.07] border border-sky-500/25 px-3 py-2.5"
          >
            <p className="text-[11px] text-sky-200/90">
              Synchronizovaná read-only peňaženka <strong>DEFI_SAVER_ARBITRUM</strong> ({formatDotDecimal(liveDefiSaver.aave_wbtc_collateral, 6)} WBTC · {formatUsd(liveDefiSaver.aave_usdc_debt, 2)} dlh).
            </p>
            <button
              type="button"
              disabled={busyKey === 'apply_live_defisaver'}
              onClick={() => void runBusy('apply_live_defisaver', onApplyLiveDefiSaver)}
              className="shrink-0 px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-xs font-semibold disabled:opacity-50 transition"
            >
              {busyKey === 'apply_live_defisaver' ? 'Aplikujem…' : 'Použiť živé DeFi Saver dáta'}
            </button>
          </div>
        )}

        {/* 3. Clean Single-Line Footer Note */}
        <p className="text-[11px] text-zinc-400 pt-1 border-t border-white/[0.06]">
          On-chain automatizácia DeFi Saver (Auto-Repay 175 % → 210 % · Auto-Boost 400 % → 350 %).
        </p>
      </section>

      {/* BENTO ROW 4: CORE BTC 67/33 CUSTODY & STRESS-TEST TABLE */}
      <section className="obsidian-card p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-medium text-zinc-200">Core BTC · Úschova 67 / 33 &amp; Stres-test</h2>
          </div>
          <NetworkBadge network="ARBITRUM" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-6 space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="obsidian-tile p-3.5">
                <p className="obsidian-kicker text-amber-400/90">Cold Storage (cieľ 67 %)</p>
                <p className="text-sm font-semibold text-white data-value mt-1">
                  {formatBtc(custody.coldStorageBtc, 6)}
                </p>
                <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                  {formatUsd(custody.coldStorageUsd, 0)} · {custody.coldSharePct.toFixed(1)} %
                </p>
              </div>
              <div className="obsidian-tile p-3.5">
                <p className="obsidian-kicker text-sky-400/90">Čistý ARB Aave (cieľ 33 %)</p>
                <p className="text-sm font-semibold text-white data-value mt-1">
                  {formatBtc(custody.netAaveBtc, 6)}
                </p>
                <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                  {formatUsd(custody.netAaveUsd, 0)} · {custody.arbSharePct.toFixed(1)} %
                </p>
              </div>
            </div>

            {custody.skimAndLockAlert && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  <strong>SKIM &amp; LOCK:</strong> Čistý Arbitrum WBTC tvorí {custody.arbSharePct.toFixed(1)} % Core BTC
                  (&gt; 38 %). Presuň prebytok {formatBtc(custody.excessArbWbtc, 6)} ({formatUsd(custody.excessArbWbtcUsd, 0)})
                  do Cold Storage.
                </span>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-400">Dávkový presun do Cold Storage ($500+)</span>
                <span className="font-semibold text-white data-value">
                  {formatUsd(Math.max(custody.excessArbWbtcUsd, custody.pendingColdStorageUsd), 0)} / $500
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden border border-white/[0.06]">
                <div
                  className={`h-full rounded-full transition-all ${
                    Math.max(custody.excessArbWbtcUsd, custody.pendingColdStorageUsd) >= 500
                      ? 'bg-emerald-500'
                      : 'bg-amber-400'
                  }`}
                  style={{
                    width: `${Math.min(100, (Math.max(custody.excessArbWbtcUsd, custody.pendingColdStorageUsd) / 500) * 100)}%`,
                  }}
                />
              </div>
              {(custody.excessArbWbtc > 0 || custody.pendingColdStorageUsd > 0) && btcPriceUsd > 0 && (
                <button
                  type="button"
                  disabled={busyKey === 'cold_move'}
                  onClick={() => {
                    const moveBtc = Math.max(
                      custody.excessArbWbtc,
                      custody.pendingColdStorageUsd / btcPriceUsd,
                    );
                    void runBusy('cold_move', () => onConfirmColdStorageMove(moveBtc));
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold disabled:opacity-50 transition"
                >
                  {busyKey === 'cold_move' ? 'Zapisujem presun…' : 'Potvrdiť presun do Cold Storage'}
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-6">
            {stress.configured && stress.scenarios.length > 0 ? (
              <div className="rounded-xl border border-white/[0.07] overflow-hidden">
                <div className="grid grid-cols-12 bg-white/[0.04] px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  <span className="col-span-5">Stres ({capitulation.anchorLabel})</span>
                  <span className="col-span-3 text-right">BTC</span>
                  <span className="col-span-2 text-right">LTV</span>
                  <span className="col-span-2 text-right">HF</span>
                </div>
                <div className="divide-y divide-white/[0.05]">
                  {stress.scenarios.map((sc) => (
                    <div
                      key={sc.dropFromAnchorPct}
                      className={`grid grid-cols-12 px-3 py-2 text-[11px] data-value ${
                        sc.isDanger ? 'bg-rose-500/10 text-rose-200' : 'text-zinc-200'
                      }`}
                    >
                      <span className="col-span-5 font-sans truncate pr-1">
                        {sc.dropFromAnchorPct === 0 ? 'Kotva (0 %)' : `${sc.dropFromAnchorPct} % pod kotvou`}
                      </span>
                      <span className="col-span-3 text-right">{formatPriceUsd(sc.btcPriceUsd)}</span>
                      <span className={`col-span-2 text-right font-semibold ${sc.simLtvPct > 55 ? 'text-amber-300' : 'text-zinc-100'}`}>
                        {sc.simLtvPct.toFixed(1)}%
                      </span>
                      <span className={`col-span-2 text-right font-semibold ${sc.simHealthFactor < 1.3 ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {sc.simHealthFactor.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="obsidian-tile p-4 text-xs text-zinc-400 space-y-1">
                <p className="font-medium text-zinc-200">Stres-test Aave V3 kolaterálu</p>
                <p>
                  Zatiaľ nie je zaznamenaný žiadny Aave V3 dlh USDC. Po pripojení DeFi Saver Smart Wallet alebo zapísaní Boostu sa tu zobrazia krízové scenáre.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ACTIVE ROTATION TRIGGERS -> BTC / sUSDS */}
      {rotationTriggers.length > 0 && (
        <section className="obsidian-card border-amber-500/28 p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-medium text-amber-300 flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4" />
            Aktívne rotačné spúšťače ({rotationTriggers.length})
          </h2>
          {rotationTriggers.map((tr) => {
            const key = `rot-${tr.asset.symbol}`;
            return (
              <div
                key={tr.asset.symbol}
                className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {tr.asset.symbol} · {tr.badgeSk}
                    </p>
                    <p className="text-[11px] text-amber-100/85 mt-0.5">{tr.reasonSk}</p>
                  </div>
                  {tr.rotateUsd > 0 && (
                    <span className="text-xs font-semibold text-amber-300 data-value shrink-0">
                      {formatUsd(tr.rotateUsd, 0)}
                    </span>
                  )}
                </div>
                {tr.severity === 'ACTION' && tr.rotateQty > 0 && (
                  <button
                    type="button"
                    disabled={busyKey === key}
                    onClick={() =>
                      runBusy(key, () =>
                        onRecordRotation({
                          fromSymbol: tr.asset.symbol,
                          rotateQty: tr.rotateQty,
                          rotateUsd: tr.rotateUsd,
                          targetSymbol: tr.targetSymbol,
                        }),
                      )
                    }
                    className="w-full py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#050811] font-semibold text-xs disabled:opacity-50 transition"
                  >
                    {busyKey === key
                      ? 'Zapisujem rotáciu…'
                      : `Zapísať rotáciu (${tr.rotatePct} % → ${tr.targetLabelSk})`}
                  </button>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* ENHANCED ASSET CARDS (WACB, TP1-TP3, OVERHEAT, COLLAPSIBLE STATE BREAKDOWN & 5-FACTOR SCORE) */}
      <section data-testid="enhanced-asset-cards" className="obsidian-card p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Aktívne DCA aktíva ({dcaHoldings.length})
          </h2>
          <span className="text-[11px] text-zinc-500">WACB · TP1–TP3 · Rozklad stavov · 5F skóre</span>
        </div>

        <div className="space-y-3">
          {dcaHoldings.map((row) => {
            const sym = row.asset.symbol;
            const analytics = computeAssetCardAnalytics({
              row,
              transactions,
              market,
              custody,
              leverage,
              noSellLock: cycle.noSellLock,
            });
            const breakdownVisible = Boolean(openBreakdown[sym]);
            const fiveFactorVisible = Boolean(openFiveFactor[sym]);
            const overheatColor =
              analytics.overheatScore >= 70
                ? 'bg-rose-400'
                : analytics.overheatScore >= 45
                  ? 'bg-amber-400'
                  : 'bg-emerald-400';

            return (
              <article
                key={sym}
                data-testid={`asset-card-${sym}`}
                className="rounded-2xl bg-[#111620] border border-white/[0.06] p-3.5 sm:p-4 space-y-3"
              >
                {/* Row 1: Symbol + Network + Live Price + Value / Weight */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#080C17] border border-white/[0.08] flex items-center justify-center shrink-0 text-[11px] font-semibold text-zinc-200 data-value">
                      {sym.slice(0, 4)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold text-white">{sym}</span>
                        <NetworkBadge network={row.asset.network} />
                        <span className="text-[10px] text-zinc-500">{row.asset.category}</span>
                      </div>
                      <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                        {formatQtyCompact(sym, row.quantity)} ks · {formatPriceUsd(row.priceUsd)}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-white data-value">
                      {formatUsd(row.valueUsd, 2)}
                    </p>
                    <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                      Váha {row.shareOfDcaPct.toFixed(1)} %
                      {analytics.tpLadder.currentGainPct !== null && (
                        <span
                          className={
                            analytics.tpLadder.currentGainPct >= 0
                              ? ' text-emerald-400'
                              : ' text-rose-400'
                          }
                        >
                          {' '}· {formatPct(analytics.tpLadder.currentGainPct, 1, true)}
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                {/* Row 2: Overheat (0-100) Mini-Bar + WACB */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] px-3 py-2 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-zinc-400">Overheat (0–100)</span>
                      <span className="font-semibold text-white data-value">
                        {analytics.overheatScore} / 100
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${overheatColor}`}
                        style={{ width: `${analytics.overheatScore}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-zinc-400">WACB (Priem. nákup)</span>
                    <span className="font-semibold text-white data-value">
                      {analytics.tpLadder.wacbUsd ? formatPriceUsd(analytics.tpLadder.wacbUsd) : '—'}
                    </span>
                  </div>
                </div>

                {/* Row 3: Automatic Take-Profit Ladder (TP1 +15%, TP2 +30%, TP3 +50%) + Lock & Rotation Pills */}
                <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] p-3 space-y-2">
                  <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] data-value">
                    <div className="rounded-lg bg-[#111620] border border-white/[0.05] px-2 py-1.5">
                      <span className="text-[10px] text-zinc-400 block">TP1 (+15 %)</span>
                      <strong className="text-emerald-300">
                        {analytics.tpLadder.tp1Usd ? formatPriceUsd(analytics.tpLadder.tp1Usd) : '—'}
                      </strong>
                    </div>
                    <div className="rounded-lg bg-[#111620] border border-white/[0.05] px-2 py-1.5">
                      <span className="text-[10px] text-zinc-400 block">TP2 (+30 %)</span>
                      <strong className="text-sky-300">
                        {analytics.tpLadder.tp2Usd ? formatPriceUsd(analytics.tpLadder.tp2Usd) : '—'}
                      </strong>
                    </div>
                    <div className="rounded-lg bg-[#111620] border border-white/[0.05] px-2 py-1.5">
                      <span className="text-[10px] text-zinc-400 block">TP3 (+50 %)</span>
                      <strong className="text-amber-300">
                        {analytics.tpLadder.tp3Usd ? formatPriceUsd(analytics.tpLadder.tp3Usd) : '—'}
                      </strong>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 flex-wrap text-[10px]">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium ${
                        analytics.tpLadder.tpLocked
                          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/28'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      }`}
                    >
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      {analytics.tpLadder.tpLockReasonSk}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-zinc-300 font-medium">
                      {analytics.tpLadder.rotationTargetSk}
                    </span>
                  </div>
                </div>

                {/* Row 4: Collapsible State Breakdown ("Rozklad stavov") — Clean Non-Overlapping Header with "Upraviť" */}
                <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] overflow-hidden">
                  <div className="px-3 py-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenBreakdown((prev) => ({ ...prev, [sym]: !prev[sym] }))
                      }
                      className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 hover:text-white min-w-0 text-left"
                    >
                      {breakdownVisible ? (
                        <ChevronUp className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span className="truncate">Rozklad stavov</span>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {STAKING_YIELD_SYMBOLS.has(sym) && (
                        <button
                          type="button"
                          onClick={() => onOpenStakingModal(sym)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/28 text-emerald-300 text-[10px] font-medium transition"
                        >
                          <PlusCircle className="w-3 h-3 shrink-0" />
                          <span>Výnos</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`edit-state-btn-${sym}`}
                        onClick={onOpenManualEntry}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[10px] font-medium transition"
                      >
                        <Pencil className="w-3 h-3 shrink-0" />
                        <span>Upraviť</span>
                      </button>
                    </div>
                  </div>

                  {breakdownVisible && (
                    <div className="px-3 pb-3 pt-1.5 border-t border-white/[0.05] space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] data-value">
                        <div className="rounded-lg bg-[#111620] p-2">
                          <span className="text-[10px] text-zinc-400 block font-sans">Liquid (Voľné)</span>
                          <strong className="text-white">
                            {formatQtyCompact(sym, analytics.stateBreakdown.liquidQty)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-[#111620] p-2">
                          <span className="text-[10px] text-zinc-400 block font-sans">Staked (Delegované)</span>
                          <strong className="text-teal-300">
                            {formatQtyCompact(sym, analytics.stateBreakdown.stakedQty)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-[#111620] p-2">
                          <span className="text-[10px] text-zinc-400 block font-sans">Collateral (Zábezpeka)</span>
                          <strong className="text-sky-300">
                            {formatQtyCompact(sym, analytics.stateBreakdown.collateralQty)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-[#111620] p-2">
                          <span className="text-[10px] text-zinc-400 block font-sans">Borrow (Dlh / Margin)</span>
                          <strong className="text-rose-300">
                            {formatQtyCompact(sym, analytics.stateBreakdown.borrowQty)}
                          </strong>
                        </div>
                      </div>
                      <p className="text-[10px] text-zinc-500 data-value">
                        Celkom = Voľné + Delegované + Zábezpeka − Dlh ={' '}
                        <strong className="text-zinc-200">
                          {formatQtyCompact(sym, analytics.stateBreakdown.netTotalQty)} {sym}
                        </strong>
                      </p>
                    </div>
                  )}
                </div>

                {/* Row 5: Compact Collapsible 5-Factor Score */}
                <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenFiveFactor((prev) => ({ ...prev, [sym]: !prev[sym] }))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-300 hover:text-white"
                  >
                    <span className="flex items-center gap-1.5">
                      {fiveFactorVisible ? (
                        <ChevronUp className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span>5-faktorové skóre</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-[10px] font-semibold text-emerald-300 data-value">
                      {analytics.fiveFactorAvg} / 100
                    </span>
                  </button>

                  {fiveFactorVisible && (
                    <div className="px-3 pb-3 pt-1.5 border-t border-white/[0.05] space-y-1.5">
                      {analytics.fiveFactors.map((factor) => (
                        <div
                          key={factor.labelSk}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="text-zinc-300 truncate">{factor.labelSk}</span>
                          <div className="flex items-center gap-2 shrink-0 data-value">
                            <span className="text-[10px] text-zinc-500">{factor.detailSk}</span>
                            <span className="w-10 text-right font-semibold text-white">
                              {factor.score}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
