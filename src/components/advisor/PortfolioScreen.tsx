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
  CartesianGrid,
  Line,
  LineChart,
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

  return (
    <div className="space-y-4">
      {/* CARD 1: 100% BTC DCA BENCHMARK + REAL ALPHA CHART (Phase 4.5 Net Equity + Phase 4.7 Chart) */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
              Čisté DCA Portfólio vs. 100 % BTC Benchmark
            </p>
            <p className="text-2xl font-extrabold text-white data-value mt-0.5">
              {formatUsd(benchmark.totalDcaUsd, 2)}
            </p>
            <p className="text-xs text-emerald-300 data-value">
              {formatBtc(benchmark.totalDcaBtc, 6)}{' '}
              {custody.debtInBtc > 0 && (
                <span className="text-[10px] text-zinc-400">(čisté imanie po odpočítaní dlhu)</span>
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 shrink-0"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Nastavenia
          </button>
        </div>

        {/* Prompt 4.9.3: Manual Portfolio Entry + Validated CSV / JSON Import Action Bar */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenManualEntry}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-xs font-semibold"
          >
            <PlusCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">+ Zapísať tokeny</span>
          </button>
          <button
            type="button"
            onClick={onOpenImportModal}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-semibold"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Import CSV / JSON</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2.5">
            <p className="text-[10px] text-zinc-400">Tieňový 100 % BTC Benchmark</p>
            <p className="text-sm font-bold text-white data-value mt-0.5">
              {benchmark.hasBenchmarkData ? formatBtc(benchmark.benchmarkBtc, 6) : '0,000000 BTC'}
            </p>
            <p className="text-[10px] text-zinc-500">
              {benchmark.hasBenchmarkData
                ? `Investované cez DCA: ${formatUsd(benchmark.dcaTxInvestedUsd, 0)}`
                : 'Zapisuj DCA nákupy pre meranie'}
            </p>
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2.5">
            <p className="text-[10px] text-zinc-400">Alfa voči 100 % BTC</p>
            <p
              className={`text-sm font-bold data-value mt-0.5 ${
                !benchmark.hasBenchmarkData
                  ? 'text-zinc-400'
                  : benchmark.alphaBtc >= 0
                    ? 'text-emerald-400'
                    : 'text-red-400'
              }`}
            >
              {benchmark.hasBenchmarkData
                ? `${benchmark.alphaBtc >= 0 ? '+' : ''}${formatBtc(benchmark.alphaBtc, 6)}`
                : '—'}
            </p>
            <p className="text-[10px] text-zinc-400 data-value">
              {benchmark.hasBenchmarkData ? formatPct(benchmark.alphaPct, 1, true) : 'Trezor je oddelený'}
            </p>
          </div>
        </div>

        {/* Phase 4.7: Real BTC Alpha Chart (NO mock curves) */}
        <div className="rounded-xl bg-black/50 border border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-white">Alfa v BTC (historický vývoj)</p>
            <span className="text-[10px] text-zinc-400">Zelená: Systém · Žltá: 100 % BTC</span>
          </div>
          {benchmarkSeries.length < 2 ? (
            <p className="text-[11px] text-zinc-400 py-4 text-center">
              Graf Alfy v BTC sa vykreslí automaticky po zapísaní aspoň 2 reálnych DCA nákupov.
            </p>
          ) : (
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={benchmarkSeries} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fill: '#9ca3af', fontSize: 10 }} />
                  <YAxis tick={{ fill: '#9ca3af', fontSize: 10 }} tickFormatter={(v) => Number(v).toFixed(3)} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B0D11',
                      border: '1px solid rgba(255,255,255,0.15)',
                      borderRadius: '12px',
                      fontSize: '11px',
                    }}
                    formatter={(val: number, name: string) => [
                      `${Number(val).toFixed(6)} BTC`,
                      name === 'systemBtc' ? 'Tvoj systém (čisté BTC)' : '100 % BTC DCA',
                    ]}
                  />
                  <Line type="monotone" dataKey="systemBtc" stroke="#34d399" strokeWidth={2} dot={false} />
                  <Line
                    type="monotone"
                    dataKey="benchmarkBtc"
                    stroke="#fbbf24"
                    strokeWidth={1.75}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </section>

      {/* CARD 2: CORE BTC (67% COLD STORAGE / 33% NET ARB AAVE) + DEFI SAVER & PÁKA */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">Core BTC · Úschova 67 / 33</h2>
          </div>
          <span className="text-xs font-bold text-amber-300 data-value">
            {portfolio.coreBtcSharePct.toFixed(1)} % z DCA
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5">
            <p className="text-[10px] text-amber-300 font-semibold">Cold Storage (cieľ 67 %)</p>
            <p className="text-sm font-bold text-white data-value mt-0.5">
              {formatBtc(custody.coldStorageBtc, 6)}
            </p>
            <p className="text-[10px] text-zinc-300 data-value">
              {formatUsd(custody.coldStorageUsd, 0)} · {custody.coldSharePct.toFixed(1)} %
            </p>
          </div>
          <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 p-2.5">
            <p className="text-[10px] text-sky-300 font-semibold">Čistý ARB Aave (cieľ 33 %)</p>
            <p className="text-sm font-bold text-white data-value mt-0.5">
              {formatBtc(custody.netAaveBtc, 6)}
            </p>
            <p className="text-[10px] text-zinc-300 data-value">
              {formatUsd(custody.netAaveUsd, 0)} · {custody.arbSharePct.toFixed(1)} %
            </p>
            {custody.debtInBtc > 0 && (
              <p className="text-[9px] text-zinc-400 data-value mt-0.5">
                Hrubý WBTC: {custody.arbWbtc.toFixed(4)}
              </p>
            )}
          </div>
        </div>

        {custody.skimAndLockAlert && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 p-2.5 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>SKIM &amp; LOCK:</strong> Čistý Arbitrum WBTC tvorí {custody.arbSharePct.toFixed(1)} % Core BTC
              (&gt; 38 %). Presuň prebytok {formatBtc(custody.excessArbWbtc, 6)} ({formatUsd(custody.excessArbWbtcUsd, 0)})
              do Cold Storage.
            </span>
          </div>
        )}

        {/* $1,000 Cold Storage Batch Progress */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-400">Dávkový presun do Cold Storage ($1 000)</span>
            <span className="font-semibold text-white data-value">
              {formatUsd(Math.max(custody.excessArbWbtcUsd, custody.pendingColdStorageUsd), 0)} / $1 000
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                custody.coldBatchReady ? 'bg-emerald-400' : 'bg-amber-400'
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
              className="w-full mt-1 py-2 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold disabled:opacity-50"
            >
              {busyKey === 'cold_move'
                ? 'Zapisujem presun…'
                : 'Potvrdiť presun do Cold Storage'}
            </button>
          )}
        </div>

        {/* PHASE 4.5 UPGRADED CARD: DEFI SAVER & PÁKA (ARBITRUM AAVE V3) */}
        <div className="rounded-xl bg-black/50 border border-white/10 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              DeFi Saver &amp; Páka (Arbitrum Aave V3)
            </h3>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border data-value ${
                leverage.highBorrowApyWarning
                  ? 'bg-red-500/20 text-red-200 border-red-500/40'
                  : 'bg-white/10 text-zinc-200 border-white/15'
              }`}
            >
              {leverage.borrowApyBadgeSk}
            </span>
          </div>

          {leverage.highBorrowApyWarning && (
            <div className="rounded-lg bg-red-500/20 border border-red-500/45 p-2 text-[11px] font-semibold text-red-100">
              {leverage.targetReasonSk}
            </div>
          )}

          {/* Live Leverage & Ratio Metrics */}
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2">
              <p className="text-[10px] text-zinc-400">Aktuálna / Cieľová páka</p>
              <p className="font-bold text-white data-value">
                {leverage.currentLeverage.toFixed(2)}× / {leverage.targetLeverage.toFixed(1)}×
              </p>
              <p className="text-[10px] text-zinc-400 data-value">
                Ratio: {leverage.currentRatioPct !== null ? `${leverage.currentRatioPct.toFixed(0)} %` : '∞'} · LTV{' '}
                {leverage.currentLtvPct.toFixed(1)} %
              </p>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2">
              <p className="text-[10px] text-zinc-400">Dlh / Likvidácia</p>
              <p className="font-bold text-emerald-300 data-value">
                {formatUsd(leverage.equity.defiDebtUsdc, 0)} USDC
              </p>
              <p className="text-[10px] text-zinc-400 data-value">
                HF {leverage.currentHealthFactor?.toFixed(2) ?? '∞'} · Liq{' '}
                {leverage.liquidationPriceUsd ? formatPriceUsd(leverage.liquidationPriceUsd) : '—'}
              </p>
            </div>
          </div>

          {/* Copy-Paste DeFi Saver Auto-Repay & Auto-Boost */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-2.5 space-y-1">
              <p className="font-bold text-amber-300">DeFi Saver Auto-Repay</p>
              <p className="text-zinc-200 data-value">
                Trigger: Ratio <strong>{leverage.autoRepay.triggerRatioPct} %</strong> (LTV {leverage.autoRepay.triggerLtvPct} %)
              </p>
              <p className="text-zinc-200 data-value">
                Target: Ratio <strong>{leverage.autoRepay.targetRatioPct} %</strong> (LTV {leverage.autoRepay.targetLtvPct} %)
              </p>
              {leverage.autoRepay.safeRepayForStressUsd > 0 && (
                <p className="text-[10px] text-orange-200">
                  Pre -30 % stres ({formatPriceUsd(leverage.autoRepay.stressPriceUsd)}): splatiť{' '}
                  <strong>{formatUsd(leverage.autoRepay.safeRepayForStressUsd, 0)}</strong>
                </p>
              )}
            </div>
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 p-2.5 space-y-1">
              <p className="font-bold text-emerald-300">DeFi Saver Auto-Boost</p>
              {leverage.autoBoost.enabled ? (
                <>
                  <p className="text-zinc-200 data-value">
                    Trigger: Ratio <strong>{leverage.autoBoost.triggerRatioPct} %</strong> (LTV {leverage.autoBoost.triggerLtvPct} %)
                  </p>
                  <p className="text-zinc-200 data-value">
                    Target: Ratio <strong>{leverage.autoBoost.targetRatioPct} %</strong> (LTV {leverage.autoBoost.targetLtvPct} %)
                  </p>
                </>
              ) : (
                <p className="text-amber-200 font-semibold">{leverage.autoBoost.statusLabelSk}</p>
              )}
            </div>
          </div>

          {/* Today's Exact Rebalance Recommendation */}
          <div className="rounded-lg bg-white/[0.04] border border-white/10 p-2.5 space-y-1">
            <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
              Dnešná akcia páky (±0,05× pásmo)
            </p>
            <p className="text-xs font-bold text-white">{leverage.rebalance.headlineSk}</p>
            <p className="text-[11px] text-zinc-300">{leverage.rebalance.detailSk}</p>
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
              className="py-2 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-xs font-semibold"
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
              className="py-2 px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold"
            >
              Zapísať Repay
            </button>
          </div>

          {/* Stress-Test Scenarios Table */}
          {stress.configured && stress.scenarios.length > 0 && (
            <div className="rounded-lg border border-white/10 overflow-hidden">
              <div className="grid grid-cols-12 bg-white/5 px-2.5 py-1.5 text-[10px] font-semibold text-zinc-400">
                <span className="col-span-5">Stres ({capitulation.anchorLabel})</span>
                <span className="col-span-3 text-right">BTC</span>
                <span className="col-span-2 text-right">LTV</span>
                <span className="col-span-2 text-right">HF</span>
              </div>
              <div className="divide-y divide-white/5">
                {stress.scenarios.map((sc) => (
                  <div
                    key={sc.dropFromAnchorPct}
                    className={`grid grid-cols-12 px-2.5 py-1.5 text-[11px] data-value ${
                      sc.isDanger ? 'bg-red-500/10 text-red-200' : 'text-zinc-200'
                    }`}
                  >
                    <span className="col-span-5 font-sans truncate pr-1">
                      {sc.dropFromAnchorPct === 0 ? 'Kotva (0 %)' : `${sc.dropFromAnchorPct} % pod kotvou`}
                    </span>
                    <span className="col-span-3 text-right">{formatPriceUsd(sc.btcPriceUsd)}</span>
                    <span
                      className={`col-span-2 text-right font-semibold ${
                        sc.simLtvPct > 55 ? 'text-orange-300' : 'text-zinc-100'
                      }`}
                    >
                      {sc.simLtvPct.toFixed(1)}%
                    </span>
                    <span
                      className={`col-span-2 text-right font-semibold ${
                        sc.simHealthFactor < 1.3 ? 'text-red-400' : 'text-emerald-300'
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
            <div className="rounded-xl bg-gradient-to-r from-orange-500/20 to-red-500/20 border border-orange-500/50 p-2.5 text-[11px] font-semibold text-orange-100 flex items-start gap-2 leading-relaxed">
              <ShieldAlert className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <span>{stress.defiSaverWarningSk}</span>
            </div>
          )}
        </div>
      </section>

      {/* CARD 3: ACTIVE ROTATION TRIGGERS -> BTC / sUSDS */}
      {rotationTriggers.length > 0 && (
        <section className="rounded-2xl bg-[#0B0D11] border border-amber-500/35 p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-amber-300 flex items-center gap-1.5">
            <ArrowRightLeft className="w-4 h-4" />
            Aktívne rotačné spúšťače ({rotationTriggers.length})
          </h2>
          {rotationTriggers.map((tr) => {
            const key = `rot-${tr.asset.symbol}`;
            return (
              <div
                key={tr.asset.symbol}
                className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-white">
                      {tr.asset.symbol} · {tr.badgeSk}
                    </p>
                    <p className="text-[11px] text-amber-100/90 mt-0.5">{tr.reasonSk}</p>
                  </div>
                  {tr.rotateUsd > 0 && (
                    <span className="text-xs font-bold text-amber-200 data-value shrink-0">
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
                    className="w-full py-2 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-semibold text-xs disabled:opacity-50"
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

      {/* CARD 4: ACTIVE DCA ASSETS BREAKDOWN + STAKING YIELD BUTTONS */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            Aktívne DCA aktíva ({dcaHoldings.length})
          </h2>
          <span className="text-[11px] text-zinc-400">Bez 4 aktív Trezoru</span>
        </div>

        <div className="space-y-2">
          {dcaHoldings.map((row) => (
            <div
              key={row.asset.symbol}
              className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-bold text-white">{row.asset.symbol}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                      {row.asset.network}
                    </span>
                    <span className="text-[10px] text-zinc-500">{row.asset.category}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                    {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: row.asset.symbol === 'BTC' ? 6 : 4 })}{' '}
                    ks · {formatPriceUsd(row.priceUsd)}
                    {row.avgCostUsd !== null && (
                      <span className="text-zinc-500"> · Priem. {formatPriceUsd(row.avgCostUsd)}</span>
                    )}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-white data-value">{formatUsd(row.valueUsd, 2)}</p>
                  <p className="text-[11px] text-zinc-400 data-value">
                    {row.shareOfDcaPct.toFixed(1)} %
                    {row.pnlUsdPct !== null && (
                      <span className={row.pnlUsdPct >= 0 ? ' text-emerald-400' : ' text-red-400'}>
                        {' '}· {formatPct(row.pnlUsdPct, 1, true)}
                      </span>
                    )}
                    {row.asset.portfolioCapPct ? ` / strop ${row.asset.portfolioCapPct} %` : ''}
                  </p>
                </div>
              </div>

              {row.asset.symbol !== 'BTC' && (
                <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 pt-1 border-t border-white/5 flex-wrap">
                  <span>
                    Výkon vs. BTC:{' '}
                    <strong
                      className={
                        row.gainVsBtcPct === null
                          ? 'text-zinc-500'
                          : row.gainVsBtcPct >= 0
                            ? 'text-emerald-400'
                            : 'text-red-400'
                      }
                    >
                      {formatPct(row.gainVsBtcPct, 1, true)}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="data-value">
                      2Y perc.: {row.altBtcPercentile2y !== null ? `${row.altBtcPercentile2y.toFixed(0)}.` : '—'}
                    </span>
                    {STAKING_YIELD_SYMBOLS.has(row.asset.symbol) && (
                      <button
                        type="button"
                        onClick={() => onOpenStakingModal(row.asset.symbol)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-semibold"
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
