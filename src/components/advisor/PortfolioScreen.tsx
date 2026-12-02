import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  HardDrive,
  Layers,
  PlusCircle,
  Settings2,
  ShieldAlert,
  TrendingUp,
  Upload,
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
import type { AaveLeverageModalDraft } from '@/components/advisor/AaveLeverageModal';
import { formatBtc, formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';

interface Props {
  portfolio: PortfolioAndRotationResult;
  capitulation: CapitulationEngineResult;
  leverage: DefiSaverLeverageResult;
  benchmarkSeries: BenchmarkTimeSeriesPoint[];
  btcPriceUsd: number;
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

export function PortfolioScreen({
  portfolio,
  capitulation,
  leverage,
  benchmarkSeries,
  btcPriceUsd,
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

  return (
    <div className="space-y-5">
      {/* 1. HERO NET WORTH & 100 % BTC BENCHMARK CARD */}
      <section className="obsidian-card relative overflow-hidden p-5 space-y-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-emerald-500/[0.06] via-transparent to-transparent"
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
                ? 'bg-[#111620] border-white/[0.06] text-zinc-400'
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

        {/* Compact Action Bar: + Zapísať tokeny, Import CSV / JSON, Nastavenia & API kľúče */}
        <div className="relative grid grid-cols-2 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onOpenManualEntry}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080A] text-xs font-semibold transition"
          >
            <PlusCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">+ Zapísať tokeny</span>
          </button>
          <button
            type="button"
            onClick={onOpenImportModal}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[#111620] hover:bg-white/[0.06] border border-white/[0.08] text-sky-300 text-xs font-medium transition"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Import CSV / JSON</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[#111620] hover:bg-white/[0.06] border border-white/[0.08] text-zinc-200 text-xs font-medium transition"
          >
            <Settings2 className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
            <span className="truncate">Nastavenia &amp; API kľúče</span>
          </button>
        </div>

        {/* Benchmark Telemetry Strip */}
        <div className="relative grid grid-cols-2 gap-2.5">
          <div className="obsidian-tile p-3">
            <p className="obsidian-kicker">Tieňový 100 % BTC</p>
            <p className="text-sm font-semibold text-white data-value mt-1">
              {benchmark.hasBenchmarkData ? formatBtc(benchmark.benchmarkBtc, 6) : '0,000000 BTC'}
            </p>
            <p className="text-[11px] text-zinc-500 data-value mt-0.5">
              {benchmark.hasBenchmarkData
                ? `Investované: ${formatUsd(benchmark.dcaTxInvestedUsd, 0)}`
                : 'Zapisuj DCA nákupy pre meranie'}
            </p>
          </div>
          <div className="obsidian-tile p-3">
            <p className="obsidian-kicker">Podiel Core BTC</p>
            <p className="text-sm font-semibold text-white data-value mt-1">
              {portfolio.coreBtcSharePct.toFixed(1)} % z DCA
            </p>
            <p className="text-[11px] text-zinc-500 mt-0.5">Trezor 80/20 je striktne oddelený</p>
          </div>
        </div>

        {/* Alpha Time-Series Chart with subtle emerald area gradient & minimal gridlines */}
        <div className="relative obsidian-tile p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-medium text-zinc-200">Alfa v BTC (historický vývoj)</p>
            <div className="flex items-center gap-3 text-[10px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Systém
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-0.5 bg-amber-400" />
                100 % BTC
              </span>
            </div>
          </div>
          {benchmarkSeries.length < 2 ? (
            <p className="text-xs text-zinc-500 py-5 text-center">
              Graf Alfy v BTC sa vykreslí automaticky po zapísaní aspoň 2 reálnych DCA nákupov.
            </p>
          ) : (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={benchmarkSeries} margin={{ top: 8, right: 6, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="obsidianAlphaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10B981" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.045)" strokeDasharray="2 4" vertical={false} />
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
                      backgroundColor: '#0A0D13',
                      border: '1px solid rgba(255,255,255,0.09)',
                      borderRadius: '12px',
                      fontSize: '11px',
                      color: '#F4F4F5',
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
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* 2. CORE BTC 67/33 & INSTITUTIONAL DEFI SAVER & PÁKA CARD */}
      <section className="obsidian-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
            <h2 className="text-sm font-medium text-zinc-200">Core BTC · Úschova 67 / 33</h2>
          </div>
          <NetworkBadge network="ARBITRUM" />
        </div>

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
          <div className="h-2 rounded-full bg-[#111620] overflow-hidden border border-white/[0.05]">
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

        {/* INSTITUTIONAL DEFI SAVER & PÁKA TELEMETRY BLOCK */}
        <div className="rounded-2xl bg-[#0B0F17] border border-white/[0.06] p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              DeFi Saver &amp; Páka (Aave V3)
            </h3>
            <span
              className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border data-value ${
                leverage.highBorrowApyWarning
                  ? 'bg-rose-500/12 text-rose-300 border-rose-500/35'
                  : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
              }`}
            >
              {leverage.borrowApyBadgeSk}
            </span>
          </div>

          {leverage.highBorrowApyWarning && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-2.5 text-xs font-medium text-rose-200">
              {leverage.targetReasonSk}
            </div>
          )}

          {/* 4-Tile Institutional Collateral / Debt / LTV / Liquidation Telemetry Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
              <p className="obsidian-kicker">LTV / Ratio</p>
              <p className="text-sm font-semibold text-white data-value mt-1">
                {leverage.currentLtvPct.toFixed(1)} %
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                Ratio {leverage.currentRatioPct !== null ? `${leverage.currentRatioPct.toFixed(0)} %` : '∞'}
              </p>
            </div>

            <div className="obsidian-tile p-2.5">
              <p className="obsidian-kicker">HF / Likvidácia</p>
              <p className="text-sm font-semibold text-emerald-400 data-value mt-1">
                HF {leverage.currentHealthFactor?.toFixed(2) ?? '∞'}
              </p>
              <p className="text-[10px] text-zinc-500 data-value">
                Liq {leverage.liquidationPriceUsd ? formatPriceUsd(leverage.liquidationPriceUsd) : '—'}
              </p>
            </div>
          </div>

          {/* Copyable Supply WBTC & Borrow-Boost USDC Action Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="obsidian-tile p-3 space-y-2">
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
              <p className="text-[10px] text-zinc-400 data-value">
                Auto-Repay: Trigger {leverage.autoRepay.triggerRatioPct} % → Target{' '}
                {leverage.autoRepay.targetRatioPct} %
              </p>
              {leverage.autoRepay.safeRepayForStressUsd > 0 && (
                <p className="text-[10px] text-amber-300 data-value">
                  Stres -30 % ({formatPriceUsd(leverage.autoRepay.stressPriceUsd)}): splatiť{' '}
                  <strong>{formatUsd(leverage.autoRepay.safeRepayForStressUsd, 0)}</strong>
                </p>
              )}
            </div>

            <div className="obsidian-tile p-3 space-y-2">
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
              {leverage.autoBoost.enabled ? (
                <p className="text-[10px] text-zinc-400 data-value">
                  Auto-Boost: Trigger {leverage.autoBoost.triggerRatioPct} % → Target{' '}
                  {leverage.autoBoost.targetRatioPct} %
                </p>
              ) : (
                <p className="text-[10px] text-amber-300 font-medium">{leverage.autoBoost.statusLabelSk}</p>
              )}
            </div>
          </div>

          {/* Today's Exact Rebalance Recommendation */}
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

          {/* Stress-Test Scenarios Table */}
          {stress.configured && stress.scenarios.length > 0 && (
            <div className="rounded-xl border border-white/[0.06] overflow-hidden">
              <div className="grid grid-cols-12 bg-[#111620] px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-zinc-400">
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
          )}

          {stress.defiSaverWarningActive && stress.defiSaverWarningSk && (
            <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 p-3 text-[11px] font-medium text-rose-200 flex items-start gap-2 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{stress.defiSaverWarningSk}</span>
            </div>
          )}
        </div>
      </section>

      {/* 3. ACTIVE ROTATION TRIGGERS -> BTC / sUSDS */}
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
                    className="w-full py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#05080A] font-semibold text-xs disabled:opacity-50 transition"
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

      {/* 4. HOLDINGS LIST (Wealthfolio-inspired structured rows) */}
      <section className="obsidian-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Aktívne DCA aktíva ({dcaHoldings.length})
          </h2>
          <span className="text-[11px] text-zinc-500">Bez 4 aktív Trezoru</span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#111620] border border-white/[0.05] overflow-hidden">
          {dcaHoldings.map((row) => (
            <div key={row.asset.symbol} className="p-3.5 hover:bg-white/[0.02] transition space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#0B0F17] border border-white/[0.07] flex items-center justify-center shrink-0 text-[11px] font-semibold text-zinc-200 data-value">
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
                <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 pt-2 border-t border-white/[0.04] flex-wrap">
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
