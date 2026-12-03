import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  HardDrive,
  Layers,
  PlusCircle,
  RefreshCw,
  Settings2,
  ShieldAlert,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AdvisorSymbol } from '@/lib/advisorAssets';
import type { BenchmarkTimeSeriesPoint, PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import type { NetWorthVsInvestedPoint } from '@/hooks/useAdvisorState';
import type { PortfolioDriftItem, UserWalletRow, WalletDriftSummary } from '@/lib/walletSync';
import type { AaveLeverageModalDraft } from '@/components/advisor/AaveLeverageModal';
import { formatBtc, formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';

interface Props {
  portfolio: PortfolioAndRotationResult;
  capitulation: CapitulationEngineResult;
  leverage: DefiSaverLeverageResult;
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

function formatQtyCompact(symbol: string, qty: number): string {
  const decimals = symbol === 'BTC' || symbol === 'WBTC' ? 6 : 4;
  return qty.toLocaleString('sk-SK', { maximumFractionDigits: decimals });
}

export function PortfolioScreen({
  portfolio,
  capitulation,
  leverage,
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

  const alphaPositive = benchmark.alphaBtc >= 0;
  const recommendedSupplyWbtc =
    custody.arbWbtc > 0 ? custody.arbWbtc : custody.netAaveBtc > 0 ? custody.netAaveBtc : 0;
  const recommendedBoostUsdc =
    leverage.rebalance.action === 'BOOST'
      ? leverage.rebalance.actionUsdc
      : leverage.rebalance.action === 'REPAY_FULL' || leverage.rebalance.action === 'REPAY_PARTIAL'
        ? leverage.rebalance.actionUsdc
        : 0;

  // LTV / Health Factor Gauge calculation (0%..80% LTV visual scale)
  const displayLtvPct = Math.max(0, Math.min(80, leverage.currentLtvPct));
  const ltvMarkerLeftPct = Math.min(100, (displayLtvPct / 80) * 100);
  const ltvTone =
    leverage.currentLtvPct <= 35
      ? { label: 'Bezpečné pásmo', text: 'text-emerald-300', badge: 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300' }
      : leverage.currentLtvPct <= 55
        ? { label: 'Zvýšená pozornosť', text: 'text-amber-300', badge: 'bg-amber-500/12 border-amber-500/30 text-amber-300' }
        : { label: 'Vysoké riziko LTV', text: 'text-rose-300', badge: 'bg-rose-500/12 border-rose-500/30 text-rose-300' };

  const liveDefiSaver = walletDrift.latestDefiSaver;
  const latestNetWorthPoint =
    netWorthVsInvestedSeries.length > 0
      ? netWorthVsInvestedSeries[netWorthVsInvestedSeries.length - 1]
      : null;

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

      {/* BENTO ROW 1: Asymmetric 12-Col Grid (Net Worth + Dual Charts 8 cols | DeFi Saver Health Gauge 4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT BENTO (8 COLS): HERO NET WORTH + ACTION BAR + DUAL CHARTS */}
        <section className="lg:col-span-8 obsidian-card relative overflow-hidden p-5 space-y-4">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-emerald-500/[0.08] via-indigo-500/[0.03] to-transparent"
          />

          <div className="relative flex items-start justify-between gap-3 flex-wrap">
            <div className="space-y-1">
              <p className="obsidian-kicker">Čisté DCA Portfólio · 100 % BTC Benchmark</p>
              <p className="text-3xl font-semibold tracking-tight text-white data-value">
                {formatUsd(benchmark.totalDcaUsd, 2)}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-medium text-emerald-400 data-value">
                  {formatBtc(benchmark.totalDcaBtc, 6)}
                </span>
                {custody.debtInBtc > 0 && (
                  <span className="text-[11px] text-zinc-500">(čisté imanie po odpočítaní dlhu)</span>
                )}
              </div>
            </div>

            {/* Crisp Colored Alpha Badge */}
            <div
              className={`inline-flex flex-col items-end rounded-xl border px-3 py-2 ${
                !benchmark.hasBenchmarkData
                  ? 'bg-white/[0.03] border-white/[0.08] text-zinc-400'
                  : alphaPositive
                    ? 'bg-emerald-500/12 border-emerald-500/28 text-emerald-300'
                    : 'bg-rose-500/12 border-rose-500/28 text-rose-300'
              }`}
            >
              <span className="text-[10px] uppercase tracking-wider opacity-80">Alfa vs 100 % BTC</span>
              <span className="text-sm font-semibold data-value mt-0.5">
                {benchmark.hasBenchmarkData ? formatPct(benchmark.alphaPct, 1, true) : '—'}
              </span>
              <span className="text-[10px] data-value opacity-85">
                {benchmark.hasBenchmarkData
                  ? `${alphaPositive ? '+' : ''}${formatBtc(benchmark.alphaBtc, 6)}`
                  : 'Čaká na 1. zápis'}
              </span>
            </div>
          </div>

          {/* Action Bar: + Zapísať tokeny, Import CSV / JSON, Nastavenia & API kľúče, Sync Peňaženiek */}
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
              title={
                userWallets.length === 0
                  ? 'Pridaj verejné peňaženky v Nastaveniach'
                  : 'Synchronizovať Read-Only peňaženky'
              }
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

          {/* Benchmark Telemetry Strip */}
          <div className="relative grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="obsidian-tile p-3">
              <p className="obsidian-kicker">Tieňový 100 % BTC</p>
              <p className="text-sm font-semibold text-white data-value mt-1">
                {benchmark.hasBenchmarkData ? formatBtc(benchmark.benchmarkBtc, 6) : '0,000000 BTC'}
              </p>
              <p className="text-[11px] text-zinc-500 data-value mt-0.5">
                {benchmark.hasBenchmarkData
                  ? `Vložené: ${formatUsd(benchmark.dcaTxInvestedUsd, 0)}`
                  : 'Zapisuj DCA nákupy'}
              </p>
            </div>
            <div className="obsidian-tile p-3">
              <p className="obsidian-kicker">Podiel Core BTC</p>
              <p className="text-sm font-semibold text-white data-value mt-1">
                {portfolio.coreBtcSharePct.toFixed(1)} % z DCA
              </p>
              <p className="text-[11px] text-zinc-500 mt-0.5">Trezor 80/20 oddelený</p>
            </div>
            <div className="obsidian-tile p-3 col-span-2 sm:col-span-1">
              <p className="obsidian-kicker">Nerealizovaný zisk</p>
              <p
                className={`text-sm font-semibold data-value mt-1 ${
                  latestNetWorthPoint && latestNetWorthPoint.netWorthUsd >= latestNetWorthPoint.investedUsd
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              >
                {latestNetWorthPoint
                  ? formatUsd(latestNetWorthPoint.netWorthUsd - latestNetWorthPoint.investedUsd, 0)
                  : '—'}
              </p>
              <p className="text-[11px] text-zinc-500 data-value mt-0.5">
                Čistá hodnota vs. vklady
              </p>
            </div>
          </div>

          {/* DUAL MODERN FINTECH CHARTS (Net Worth vs. Invested Capital + 100% BTC Alpha) */}
          <div className="relative grid grid-cols-1 xl:grid-cols-2 gap-3">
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
              {netWorthVsInvestedSeries.length < 2 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  Graf hodnoty vs. vloženého kapitálu sa vykreslí po aspoň 2 zapísaných DCA nákupoch.
                </p>
              ) : (
                <div className="h-48 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={netWorthVsInvestedSeries}
                      margin={{ top: 8, right: 6, left: -10, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="bentoNetWorthWash" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10B981" stopOpacity={0.14} />
                          <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                        </linearGradient>
                        <linearGradient id="bentoInvestedWash" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#6366F1" stopOpacity={0.1} />
                          <stop offset="100%" stopColor="#6366F1" stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.045)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#71717A', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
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
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        formatter={(val: number, name: string) => [
                          formatUsd(Number(val), 2),
                          name === 'netWorthUsd' ? 'Celková hodnota' : 'Vložený kapitál',
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="investedUsd"
                        stroke="#818CF8"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        fill="url(#bentoInvestedWash)"
                        dot={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="netWorthUsd"
                        stroke="#10B981"
                        strokeWidth={2}
                        fill="url(#bentoNetWorthWash)"
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* CHART 2: 100 % BTC Benchmark Alpha */}
            <div className="obsidian-tile p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-medium text-zinc-100">100 % BTC Benchmark (Alfa)</p>
                <div className="flex items-center gap-2.5 text-[10px] text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    Systém
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-0.5 bg-amber-400" />
                    100 % BTC
                  </span>
                </div>
              </div>
              {benchmarkSeries.length < 2 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  Graf Alfy v BTC sa vykreslí automaticky po zapísaní aspoň 2 reálnych DCA nákupov.
                </p>
              ) : (
                <div className="h-48 w-full">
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
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#71717A', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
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
                          fontVariantNumeric: 'tabular-nums',
                        }}
                        formatter={(val: number, name: string) => [
                          `${Number(val).toFixed(6)} BTC`,
                          name === 'systemBtc' ? 'Tvoj systém (čisté BTC)' : '100 % BTC DCA',
                        ]}
                      />
                      <Area
                        type="monotone"
                        dataKey="systemBtc"
                        stroke="#10B981"
                        strokeWidth={2}
                        fill="url(#obsidianAlphaFill)"
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="benchmarkBtc"
                        stroke="#F59E0B"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT BENTO (4 COLS): DEFI SAVER & PÁKA + LTV / HEALTH FACTOR GAUGE */}
        <section
          data-testid="defi-saver-bento-card"
          className="lg:col-span-4 obsidian-card p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-medium text-zinc-100 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              DeFi Saver &amp; Páka
            </h2>
            <span
              className={`text-[10px] font-medium px-2.5 py-0.5 rounded-full border data-value ${
                leverage.highBorrowApyWarning
                  ? 'bg-rose-500/12 text-rose-300 border-rose-500/35'
                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
              }`}
            >
              {leverage.borrowApyBadgeSk}
            </span>
          </div>

          {/* VISUAL LTV / HEALTH FACTOR PROGRESS GAUGE */}
          <div data-testid="ltv-health-gauge" className="obsidian-tile p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="obsidian-kicker">LTV / Health Factor Gauge</p>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-2xl font-semibold text-white data-value">
                    {leverage.currentLtvPct.toFixed(1)} %
                  </span>
                  <span className="text-xs font-medium text-emerald-400 data-value">
                    HF {leverage.currentHealthFactor?.toFixed(2) ?? '∞'}
                  </span>
                </div>
              </div>
              <span className={`text-[10px] font-semibold px-2.5 py-1 rounded-full border ${ltvTone.badge}`}>
                {ltvTone.label}
              </span>
            </div>

            {/* Segmented Risk Progress Bar (0% -> 35% Safe -> 55% Caution -> 80% Liq) */}
            <div className="relative pt-1">
              <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-white/[0.06] border border-white/[0.08]">
                <div className="h-full bg-emerald-500/65" style={{ width: '43.75%' }} />
                <div className="h-full bg-amber-500/65" style={{ width: '25%' }} />
                <div className="h-full bg-rose-500/70" style={{ width: '31.25%' }} />
              </div>
              <div
                aria-hidden="true"
                className="absolute top-0 w-3 h-4 -ml-1.5 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] border-2 border-[#050811] transition-all duration-300"
                style={{ left: `${ltvMarkerLeftPct}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[10px] text-zinc-500 data-value">
              <span>0 %</span>
              <span>35 % cieľ</span>
              <span>55 % pozor</span>
              <span>80 % liq</span>
            </div>
          </div>

          {/* LIVE DEFI SAVER ON-CHAIN SNAPSHOT + 1-CLICK APPLY */}
          {liveDefiSaver && (
            <div
              data-testid="live-defi-saver-sync"
              className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-sky-200 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-sky-400" />
                  Živé Aave V3 dáta (Arbitrum)
                </span>
                <span className="text-[10px] text-sky-300 data-value">
                  HF {liveDefiSaver.healthFactor?.toFixed(2) ?? '∞'} · LTV {liveDefiSaver.currentLtvPct.toFixed(1)} %
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] data-value">
                <div className="rounded-lg bg-[#050811]/60 px-2.5 py-1.5">
                  <span className="text-zinc-400 block text-[10px]">Kolaterál WBTC</span>
                  <strong className="text-white">{liveDefiSaver.collateralWbtc.toFixed(6)} BTC</strong>
                  <span className="block text-[10px] text-zinc-400">
                    {formatUsd(liveDefiSaver.collateralUsd, 0)}
                  </span>
                </div>
                <div className="rounded-lg bg-[#050811]/60 px-2.5 py-1.5">
                  <span className="text-zinc-400 block text-[10px]">Dlh USDC</span>
                  <strong className="text-amber-300">{formatUsd(liveDefiSaver.debtUsdc, 2)}</strong>
                  <span className="block text-[10px] text-zinc-400">
                    Ratio {liveDefiSaver.collateralRatioPct ? `${liveDefiSaver.collateralRatioPct.toFixed(0)} %` : '∞'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={busyKey === 'apply_live_defisaver'}
                onClick={() => runBusy('apply_live_defisaver', onApplyLiveDefiSaver)}
                className="w-full py-2 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#050811] text-xs font-semibold transition disabled:opacity-50"
              >
                {busyKey === 'apply_live_defisaver'
                  ? 'Aplikujem živé dáta…'
                  : 'Použiť živé DeFi Saver dáta'}
              </button>
            </div>
          )}

          {leverage.highBorrowApyWarning && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-2.5 text-xs font-medium text-rose-200">
              {leverage.targetReasonSk}
            </div>
          )}

          {/* 4-Tile Collateral / Debt / Ratio / Liquidation */}
          <div className="grid grid-cols-2 gap-2">
            <div className="obsidian-tile p-2.5">
              <p className="obsidian-kicker">Kolaterál WBTC</p>
              <p className="text-sm font-semibold text-white data-value mt-1">
                {custody.arbWbtc.toFixed(4)}
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                {formatUsd(custody.arbWbtc * btcPriceUsd, 0)}
              </p>
            </div>

            <div className="obsidian-tile p-2.5">
              <p className="obsidian-kicker">Dlh USDC</p>
              <p className="text-sm font-semibold text-amber-300 data-value mt-1">
                {formatUsd(leverage.equity.defiDebtUsdc, 0)}
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                Páka {leverage.currentLeverage.toFixed(2)}× / {leverage.targetLeverage.toFixed(1)}×
              </p>
            </div>

            <div className="obsidian-tile p-2.5">
              <p className="obsidian-kicker">Ratio</p>
              <p className="text-sm font-semibold text-white data-value mt-1">
                {leverage.currentRatioPct !== null ? `${leverage.currentRatioPct.toFixed(0)} %` : '∞'}
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                Auto-Repay {leverage.autoRepay.triggerRatioPct} %
              </p>
            </div>

            <div className="obsidian-tile p-2.5">
              <p className="obsidian-kicker">Likvidácia BTC</p>
              <p className="text-sm font-semibold text-rose-300 data-value mt-1">
                {leverage.liquidationPriceUsd ? formatPriceUsd(leverage.liquidationPriceUsd) : '—'}
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                Cieľ {leverage.targetLeverage.toFixed(2)}×
              </p>
            </div>
          </div>

          {/* Copyable Supply WBTC & Borrow-Boost USDC */}
          <div className="space-y-2">
            <div className="obsidian-tile p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="obsidian-kicker text-sky-400/90">Supply WBTC</span>
                <CopyPill
                  valueToCopy={formatDotDecimal(recommendedSupplyWbtc, 6)}
                  label="Kopírovať WBTC"
                />
              </div>
              <p className="text-sm font-semibold text-white data-value">
                {recommendedSupplyWbtc.toFixed(6)} WBTC
              </p>
            </div>

            <div className="obsidian-tile p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="obsidian-kicker text-emerald-400/90">Borrow-Boost USDC</span>
                <CopyPill
                  valueToCopy={formatDotDecimal(recommendedBoostUsdc, 2)}
                  label="Kopírovať USDC"
                />
              </div>
              <p className="text-sm font-semibold text-white data-value">
                {recommendedBoostUsdc > 0 ? `${formatUsd(recommendedBoostUsdc, 2)} USDC` : '0,00 USDC'}
              </p>
              <p className="text-[10px] text-zinc-400">
                {leverage.autoBoost.enabled
                  ? `Auto-Boost: ${leverage.autoBoost.triggerRatioPct} % → ${leverage.autoBoost.targetRatioPct} %`
                  : leverage.autoBoost.statusLabelSk}
              </p>
            </div>
          </div>

          {/* Rebalance Recommendation */}
          <div className="obsidian-tile p-3 space-y-1">
            <p className="obsidian-kicker">Dnešná akcia páky (±0,05× pásmo)</p>
            <p className="text-xs font-semibold text-white">{leverage.rebalance.headlineSk}</p>
            <p className="text-[11px] text-zinc-400">{leverage.rebalance.detailSk}</p>
          </div>

          {/* 1-Click Boost & Repay Recording Modals */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                onOpenAaveModal({
                  mode: 'BOOST',
                  suggestedUsdc: leverage.rebalance.action === 'BOOST' ? leverage.rebalance.actionUsdc : 0,
                  btcPriceUsd,
                })
              }
              className="py-2.5 px-3 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition"
            >
              Zapísať Boost
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenAaveModal({
                  mode: 'REPAY',
                  suggestedUsdc:
                    leverage.rebalance.action === 'REPAY_FULL' || leverage.rebalance.action === 'REPAY_PARTIAL'
                      ? leverage.rebalance.actionUsdc
                      : leverage.equity.defiDebtUsdc,
                  btcPriceUsd,
                })
              }
              className="py-2.5 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold transition"
            >
              Zapísať Repay
            </button>
          </div>

          {stress.defiSaverWarningActive && stress.defiSaverWarningSk && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-3 text-[11px] font-medium text-rose-200 flex items-start gap-2 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{stress.defiSaverWarningSk}</span>
            </div>
          )}
        </section>
      </div>

      {/* BENTO ROW 2: CORE BTC 67/33 CUSTODY & STRESS-TEST TABLE */}
      <section className="obsidian-card p-5 space-y-4">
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
                {custody.debtInBtc > 0 && (
                  <p className="text-[10px] text-zinc-500 data-value mt-0.5">
                    Hrubý WBTC: {custody.arbWbtc.toFixed(4)}
                  </p>
                )}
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

            {/* $1,000 Cold Storage Batch Progress */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-400">Dávkový presun do Cold Storage ($1 000)</span>
                <span className="font-semibold text-white data-value">
                  {formatUsd(Math.max(custody.excessArbWbtcUsd, custody.pendingColdStorageUsd), 0)} / $1 000
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden border border-white/[0.06]">
                <div
                  className={`h-full rounded-full transition-all ${
                    custody.coldBatchReady ? 'bg-emerald-500' : 'bg-amber-400'
                  }`}
                  style={{ width: `${custody.coldBatchProgressPct}%` }}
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
                      <span
                        className={`col-span-2 text-right font-semibold ${
                          sc.simLtvPct > 55 ? 'text-amber-300' : 'text-zinc-100'
                        }`}
                      >
                        {sc.simLtvPct.toFixed(1)}%
                      </span>
                      <span
                        className={`col-span-2 text-right font-semibold ${
                          sc.simHealthFactor < 1.3 ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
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
        <section className="obsidian-card border-amber-500/28 p-5 space-y-3">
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

      {/* HOLDINGS LIST */}
      <section className="obsidian-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Aktívne DCA aktíva ({dcaHoldings.length})
          </h2>
          <span className="text-[11px] text-zinc-500">Bez 4 aktív Trezoru</span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-white/[0.025] border border-white/[0.06] overflow-hidden">
          {dcaHoldings.map((row) => (
            <div key={row.asset.symbol} className="p-3.5 hover:bg-white/[0.025] transition space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#080C17] border border-white/[0.08] flex items-center justify-center shrink-0 text-[11px] font-semibold text-zinc-200 data-value">
                    {row.asset.symbol.slice(0, 4)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-semibold text-white">{row.asset.symbol}</span>
                      <NetworkBadge network={row.asset.network} />
                      <span className="text-[10px] text-zinc-500">{row.asset.category}</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 data-value mt-0.5 truncate">
                      {row.quantity.toLocaleString('sk-SK', {
                        maximumFractionDigits: row.asset.symbol === 'BTC' ? 6 : 4,
                      })}{' '}
                      ks · {formatPriceUsd(row.priceUsd)}
                      {row.avgCostUsd !== null && (
                        <span className="text-zinc-500"> · Priem. {formatPriceUsd(row.avgCostUsd)}</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-sm font-semibold text-white data-value">
                    {formatUsd(row.valueUsd, 2)}
                  </p>
                  <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                    {row.shareOfDcaPct.toFixed(1)} %
                    {row.pnlUsdPct !== null && (
                      <span className={row.pnlUsdPct >= 0 ? ' text-emerald-400' : ' text-rose-400'}>
                        {' '}· {formatPct(row.pnlUsdPct, 1, true)}
                      </span>
                    )}
                    {row.asset.portfolioCapPct ? ` / ${row.asset.portfolioCapPct} %` : ''}
                  </p>
                </div>
              </div>

              {row.asset.symbol !== 'BTC' && (
                <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 pt-2 border-t border-white/[0.05] flex-wrap">
                  <span>
                    Výkon vs. BTC:{' '}
                    <strong
                      className={`data-value ${
                        row.gainVsBtcPct === null
                          ? 'text-zinc-500'
                          : row.gainVsBtcPct >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                      }`}
                    >
                      {formatPct(row.gainVsBtcPct, 1, true)}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="data-value text-zinc-500">
                      2Y perc.: {row.altBtcPercentile2y !== null ? `${row.altBtcPercentile2y.toFixed(0)}.` : '—'}
                    </span>
                    {STAKING_YIELD_SYMBOLS.has(row.asset.symbol) && (
                      <button
                        type="button"
                        onClick={() => onOpenStakingModal(row.asset.symbol)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/28 text-emerald-300 font-medium transition"
                      >
                        <PlusCircle className="w-3 h-3" />
                        Staking výnos
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
