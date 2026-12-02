import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  HardDrive,
  Settings2,
  ShieldAlert,
  TrendingUp,
  Layers,
} from 'lucide-react';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import { formatBtc, formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';

interface Props {
  portfolio: PortfolioAndRotationResult;
  capitulation: CapitulationEngineResult;
  onOpenSettings: () => void;
  onConfirmColdStorageMove: (btcAmount: number) => Promise<void>;
  onRecordRotation: (params: {
    fromSymbol: PortfolioAndRotationResult['rotationTriggers'][number]['asset']['symbol'];
    rotateQty: number;
    rotateUsd: number;
    targetSymbol: 'BTC' | 'sUSDS';
  }) => Promise<void>;
}

export function PortfolioScreen({
  portfolio,
  capitulation,
  onOpenSettings,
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
      {/* CARD 1: 100% BTC DCA BENCHMARK */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
              9-aktívové DCA Portfólio vs. 100 % BTC Benchmark
            </p>
            <p className="text-2xl font-extrabold text-white data-value mt-0.5">
              {formatUsd(benchmark.totalDcaUsd, 2)}
            </p>
            <p className="text-xs text-emerald-300 data-value">
              {formatBtc(benchmark.totalDcaBtc, 6)}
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
      </section>

      {/* CARD 2: CORE BTC (67% COLD STORAGE / 33% ARB WBTC) + AAVE V3 STRESS-TEST */}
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
            <p className="text-[10px] text-sky-300 font-semibold">Arbitrum WBTC (cieľ 33 %)</p>
            <p className="text-sm font-bold text-white data-value mt-0.5">
              {formatBtc(custody.arbWbtc, 6)}
            </p>
            <p className="text-[10px] text-zinc-300 data-value">
              {formatUsd(custody.arbWbtcUsd, 0)} · {custody.arbSharePct.toFixed(1)} %
            </p>
          </div>
        </div>

        {/* SKIM & LOCK Warning if ARB WBTC > 38% */}
        {custody.skimAndLockAlert && (
          <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 p-2.5 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>SKIM & LOCK:</strong> Arbitrum WBTC tvorí {custody.arbSharePct.toFixed(1)} % Core BTC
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
              {formatUsd(custody.excessArbWbtcUsd, 0)} / $1 000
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
          {custody.excessArbWbtc > 0 && (
            <button
              type="button"
              disabled={busyKey === 'cold_move'}
              onClick={() => runBusy('cold_move', () => onConfirmColdStorageMove(custody.excessArbWbtc))}
              className="w-full mt-1 py-2 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold disabled:opacity-50"
            >
              {busyKey === 'cold_move'
                ? 'Zapisujem presun…'
                : `Potvrdiť presun do Cold Storage (${formatBtc(custody.excessArbWbtc, 6)})`}
            </button>
          )}
        </div>

        {/* SUBCARD: AAVE V3 STRES-TEST (1.4x PÁKA) — Prompt 4 */}
        <div className="rounded-xl bg-black/50 border border-white/10 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              Aave V3 Stres-test (1.4× páka · LT 78 %)
            </h3>
            <span className="text-[10px] text-zinc-400">Arbitrum WBTC / USDC</span>
          </div>

          {!stress.configured ? (
            <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2.5 text-xs text-zinc-300 space-y-2">
              <p>{stress.missingHintSk}</p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-200 text-xs font-semibold"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Doplniť v Nastaveniach portfólia
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2">
                  <p className="text-[10px] text-zinc-400">Aktuálne LTV / Páka</p>
                  <p className="font-bold text-white data-value">
                    {stress.currentLtvPct.toFixed(1)} % · {stress.currentLeverage.toFixed(2)}×
                  </p>
                </div>
                <div className="rounded-lg bg-white/[0.03] border border-white/10 p-2">
                  <p className="text-[10px] text-zinc-400">Health Factor / Likvidácia</p>
                  <p className="font-bold text-emerald-300 data-value">
                    HF {stress.currentHealthFactor.toFixed(2)} · {formatPriceUsd(stress.liquidationPriceUsd)}
                  </p>
                </div>
              </div>

              {/* Compact 390px-safe stress-test table */}
              {stress.scenarios.length > 0 && (
                <div className="rounded-lg border border-white/10 overflow-hidden">
                  <div className="grid grid-cols-12 bg-white/5 px-2.5 py-1.5 text-[10px] font-semibold text-zinc-400">
                    <span className="col-span-5">Scenár ({capitulation.anchorLabel})</span>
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

              {/* Automatic DeFi Saver warning (> 55% LTV at -30%) */}
              {stress.defiSaverWarningActive && stress.defiSaverWarningSk && (
                <div className="rounded-xl bg-gradient-to-r from-orange-500/20 to-red-500/20 border border-orange-500/50 p-2.5 text-[11px] font-semibold text-orange-100 flex items-start gap-2 leading-relaxed">
                  <ShieldAlert className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                  <span>{stress.defiSaverWarningSk}</span>
                </div>
              )}
            </>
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

      {/* CARD 4: 9 DCA ASSETS BREAKDOWN */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400" />
            9 DCA aktív (Arbitrum & Solana)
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
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-white">{row.asset.symbol}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                      {row.asset.network}
                    </span>
                    <span className="text-[10px] text-zinc-500">{row.asset.category}</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 data-value mt-0.5">
                    {row.quantity.toLocaleString('sk-SK', { maximumFractionDigits: row.asset.symbol === 'BTC' ? 6 : 4 })}{' '}
                    ks · {formatPriceUsd(row.priceUsd)}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-white data-value">{formatUsd(row.valueUsd, 2)}</p>
                  <p className="text-[11px] text-zinc-400 data-value">
                    {row.shareOfDcaPct.toFixed(1)} %
                    {row.asset.portfolioCapPct ? ` / strop ${row.asset.portfolioCapPct} %` : ''}
                  </p>
                </div>
              </div>

              {row.asset.symbol !== 'BTC' && (
                <div className="flex items-center justify-between text-[10px] text-zinc-400 pt-1 border-t border-white/5">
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
                  <span className="data-value">
                    2Y perc.: {row.altBtcPercentile2y !== null ? `${row.altBtcPercentile2y.toFixed(0)}.` : '—'}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
