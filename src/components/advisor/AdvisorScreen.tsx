import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Lock,
  ShieldAlert,
  Sparkles,
  Wallet,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  PiggyBank,
} from 'lucide-react';
import type { MarketCache, SystemState } from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { ScoringEngineResult } from '@/lib/scoringEngine';
import type { ExecutionPlanResult } from '@/lib/executionEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';
import type { MarketBuyDraft } from '@/components/advisor/RecordMarketBuyModal';
import { formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';

interface Props {
  systemState: SystemState;
  market: MarketCache | null;
  isStale: boolean;
  syncError: string | null;
  weeklyBudgetUsd: number;
  onChangeWeeklyBudget: (val: number) => void;
  cycle: CycleEvaluationResult;
  capitulation: CapitulationEngineResult;
  scoring: ScoringEngineResult;
  execution: ExecutionPlanResult;
  vault: VaultEngineResult;
  onOpenMarketBuy: (draft: MarketBuyDraft) => void;
  onCreateLimitOrder: (params: { symbol: MarketBuyDraft['symbol']; targetPriceUsd: number; orderUsd: number }) => Promise<void>;
  onSaveBrakeToReserve: (usd: number) => Promise<void>;
  onRecordVaultDripOut: (amountUsd: number) => Promise<void>;
  onRecordVaultDripIn: (params: { fromSusdsUsd: number; fromGldxUsd: number }) => Promise<void>;
}

const ZONE_BADGE_CLASSES: Record<CycleEvaluationResult['zone']['tone'], string> = {
  emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  teal: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  sky: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  slate: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  orange: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  red: 'bg-red-500/15 text-red-300 border-red-500/30',
};

export function AdvisorScreen({
  systemState,
  market,
  isStale,
  syncError,
  weeklyBudgetUsd,
  onChangeWeeklyBudget,
  cycle,
  capitulation,
  scoring,
  execution,
  vault,
  onOpenMarketBuy,
  onCreateLimitOrder,
  onSaveBrakeToReserve,
  onRecordVaultDripOut,
  onRecordVaultDripIn,
}: Props) {
  const [showAllScores, setShowAllScores] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [budgetText, setBudgetText] = useState<string>(String(weeklyBudgetUsd));

  const handleBudgetInput = (raw: string) => {
    setBudgetText(raw);
    const parsed = Number(raw.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) {
      onChangeWeeklyBudget(parsed);
    }
  };

  const applyPresetBudget = (val: number) => {
    setBudgetText(String(val));
    onChangeWeeklyBudget(val);
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const drip = vault.weeklyDrip;

  return (
    <div className="space-y-4">
      {/* Global API Sanity / Stale Warning */}
      {(syncError || isStale || market?.sanity_status === 'VERIFY_DATA') && (
        <div className="rounded-2xl border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-200 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {syncError
                ? 'OVERIŤ DÁTA — Chyba načítania API'
                : isStale
                  ? 'UPOZORNENIE: Trhové dáta sú staršie než 12 hodín'
                  : 'OVERIŤ DÁTA — Niektoré API ceny vyžadujú kontrolu'}
            </span>
          </div>
          {syncError && <p className="text-red-200/90">{syncError}</p>}
          {market?.sanity_warnings?.slice(0, 3).map((w, i) => (
            <p key={i} className="text-red-200/80">
              • {w}
            </p>
          ))}
        </div>
      )}

      {/* CARD 1: BTC CYCLE TEPLOMER + WEEKLY VAULT DRIP + RADAR DNA */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-medium">
              BTC Cycle Teplomer
            </p>
            <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
              <span className="text-3xl font-extrabold text-white data-value">
                {cycle.sBtc.toFixed(1)}
              </span>
              <span className="text-xs text-zinc-400">/ 100</span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${ZONE_BADGE_CLASSES[cycle.zone.tone]}`}
              >
                {cycle.zone.titleSk} ({cycle.zone.rangeLabel})
              </span>
            </div>
          </div>

          <div className="text-right shrink-0">
            <span
              className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                cycle.phase === 'BEAR_MARKET'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
              }`}
            >
              {cycle.phaseLabelSk}
            </span>
            <p className="text-[11px] text-zinc-400 mt-1 data-value">
              Týž. {cycle.weeksSincePivot.toFixed(0)} / {cycle.expectedPhaseWeeks.toFixed(0)}
            </p>
          </div>
        </div>

        {/* 3 S_BTC components + live BTC / F&G strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-zinc-400">Valuácia (55 %)</p>
            <p className="text-sm font-bold text-white data-value">{cycle.pValuation.toFixed(0)}</p>
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-zinc-400">Momentum (35 %)</p>
            <p className="text-sm font-bold text-white data-value">{cycle.pMomentum.toFixed(0)}</p>
          </div>
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-2">
            <p className="text-[10px] text-zinc-400">Čas EWMA (10 %)</p>
            <p className="text-sm font-bold text-white data-value">{cycle.pTime.toFixed(0)}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-200 data-value">
            BTC {formatPriceUsd(market?.btc_price_usd)}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-300 data-value">
            200W SMA {formatPriceUsd(market?.btc_200w_sma)}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-300 data-value">
            F&G {market?.fear_greed_index ?? '—'}
          </span>
          {market?.mstr_mnav !== null && market?.mstr_mnav !== undefined && (
            <span className="px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 data-value">
              MSTR mNAV {market.mstr_mnav.toFixed(2)}×
            </span>
          )}
        </div>

        {/* NO_SELL_LOCK Shield */}
        {cycle.noSellLock && (
          <div className="rounded-xl bg-red-500/15 border border-red-500/40 p-2.5 flex items-start gap-2 text-xs text-red-200">
            <Lock className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{cycle.noSellLockReasonSk}</span>
          </div>
        )}

        {/* 1-sentence cyclic instruction */}
        <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1.5">
          <p className="text-xs leading-relaxed text-zinc-100 font-medium">
            {cycle.zone.instructionSk}
          </p>
          <p className="text-[11px] text-zinc-400">
            Páka Aave V3 (1.4×): <span className="text-zinc-200">{cycle.zone.aaveLeverageGuidanceSk}</span>
          </p>
        </div>

        {/* WEEKLY VAULT DRIP ACTION IN USD (Prompt 4) */}
        <div
          className={`rounded-xl border p-3 space-y-2 ${
            drip.direction === 'DRIP_OUT'
              ? 'bg-orange-500/10 border-orange-500/30'
              : drip.direction === 'DRIP_IN'
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : 'bg-white/[0.03] border-white/10'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                Týždenná akcia 80/20 Trezoru (ARB WBTC ↔ Munícia)
              </p>
              <p className="text-xs font-semibold text-white">{drip.headlineSk}</p>
            </div>
            {drip.acceleratorBadgeSk && (
              <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-300 border border-emerald-400/40">
                {drip.acceleratorBadgeSk}
              </span>
            )}
            {drip.stopBadgeSk && (
              <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/40">
                {drip.stopBadgeSk}
              </span>
            )}
          </div>

          <p className="text-[11px] text-zinc-300 leading-relaxed">{drip.detailSk}</p>

          {drip.deleverageCalloutSk && (
            <div className="rounded-lg bg-amber-500/15 border border-amber-500/40 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
              {drip.deleverageCalloutSk}
            </div>
          )}

          {/* 1-click Vault Drip buttons */}
          {drip.direction === 'DRIP_OUT' && drip.amountUsd > 0 && !cycle.noSellLock && !drip.stoppedBy20PctFloor && (
            <button
              type="button"
              disabled={busyAction === 'drip_out'}
              onClick={() => runAction('drip_out', () => onRecordVaultDripOut(drip.amountUsd))}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-black font-semibold text-xs disabled:opacity-50"
            >
              <ArrowUpRight className="w-4 h-4" />
              {busyAction === 'drip_out'
                ? 'Zapisujem odliv…'
                : `Zapísať odliv (${formatUsd(drip.amountUsd, 0)} WBTC → sUSDS)`}
            </button>
          )}

          {drip.direction === 'DRIP_IN' && drip.amountUsd > 0 && (
            <button
              type="button"
              disabled={busyAction === 'drip_in'}
              onClick={() =>
                runAction('drip_in', () =>
                  onRecordVaultDripIn({
                    fromSusdsUsd: drip.inFromSusdsUsd,
                    fromGldxUsd: drip.inFromGldxUsd,
                  }),
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs disabled:opacity-50"
            >
              <ArrowDownRight className="w-4 h-4" />
              {busyAction === 'drip_in'
                ? 'Zapisujem prítok…'
                : `Zapísať prítok (${formatUsd(drip.amountUsd, 0)} Munícia → ARB WBTC)`}
            </button>
          )}
        </div>

        {/* COMPACT RADAR DNA ROW (Prompt 4) */}
        <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[11px] font-semibold text-zinc-200">
              Radar dna · {capitulation.anchorLabel}:{' '}
              <span className="data-value text-white">{formatPriceUsd(capitulation.anchorPriceUsd)}</span>
            </p>
            <div className="flex items-center gap-1.5">
              <span
                className={`text-[11px] font-semibold data-value ${
                  capitulation.distancePct < 0 ? 'text-emerald-400' : 'text-zinc-300'
                }`}
              >
                Vzdialenosť: {formatPct(capitulation.distancePct, 1, true)}
              </span>
              {capitulation.acceleratorBadgeSk && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  {capitulation.acceleratorBadgeSk}
                </span>
              )}
            </div>
          </div>

          {capitulation.historicalLevels.length > 0 && (
            <div className="grid grid-cols-3 gap-1.5">
              {capitulation.historicalLevels.map((lvl) => (
                <div
                  key={lvl.dropPct}
                  className={`rounded-lg px-2 py-1.5 border text-center ${
                    lvl.reached
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                      : 'bg-black/40 border-white/10 text-zinc-300'
                  }`}
                >
                  <p className="text-[10px] text-zinc-400">{lvl.dropPct} %</p>
                  <p className="text-xs font-bold data-value">{formatPriceUsd(lvl.priceUsd)}</p>
                  <p className="text-[9px] text-zinc-500 truncate">
                    {lvl.dropPct === -13 ? 'vzorec 2020' : lvl.dropPct === -20 ? 'vzorec 2022' : '2018–2019'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* CARD 2: SINGLE NUMERIC WEEKLY INPUT (ZERO SLIDERS!) + BRAKE/BOOST */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="weekly-dca-input" className="text-xs font-semibold text-white">
            Vklad na tento týždeň ($)
          </label>
          <span className="text-[11px] text-zinc-400 data-value">
            Rezerva: <strong className="text-sky-300">{formatUsd(systemState.cash_reserve_usd, 0)}</strong>
          </span>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 font-semibold">$</span>
            <input
              id="weekly-dca-input"
              type="number"
              inputMode="decimal"
              min="0"
              step="10"
              value={budgetText}
              onChange={(e) => handleBudgetInput(e.target.value)}
              placeholder="200"
              className="w-full rounded-xl bg-white/5 border border-white/15 pl-7 pr-3 py-2.5 text-lg font-bold text-white data-value focus:outline-none focus:border-emerald-400"
            />
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[100, 200, 350, 500].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyPresetBudget(preset)}
                className={`py-1.5 rounded-lg text-xs font-semibold data-value border transition ${
                  weeklyBudgetUsd === preset
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                }`}
              >
                ${preset}
              </button>
            ))}
          </div>
        </div>

        {/* Brake / Boost Mode Box */}
        <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-300">
              <Sparkles className="w-3.5 h-3.5" />
              {execution.modeLabelSk}
            </span>
            <span className="text-xs font-bold text-white data-value">
              Na nákup: {formatUsd(execution.effectiveDeployUsd, 2)}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">{execution.modeDescriptionSk}</p>

          {execution.savedToReserveUsd > 0 && (
            <button
              type="button"
              disabled={busyAction === 'save_reserve'}
              onClick={() => runAction('save_reserve', () => onSaveBrakeToReserve(execution.savedToReserveUsd))}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-semibold"
            >
              <PiggyBank className="w-4 h-4" />
              {busyAction === 'save_reserve'
                ? 'Ukladám…'
                : `Uložiť prebytok Brzdy (${formatUsd(execution.savedToReserveUsd, 2)}) do cash rezervy`}
            </button>
          )}
        </div>

        {/* Network Transfer Split */}
        {execution.orders.length > 0 && (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">
                Arbitrum One
              </p>
              <p className="text-base font-bold text-white data-value">
                {formatUsd(execution.arbitrumTotalUsd, 2)}
              </p>
              <p className="text-[10px] text-zinc-400">CoW Swap / Matcha</p>
            </div>
            <div className="rounded-xl bg-purple-500/10 border border-purple-500/25 p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-purple-300 font-semibold">
                Solana
              </p>
              <p className="text-base font-bold text-white data-value">
                {formatUsd(execution.solanaTotalUsd, 2)}
              </p>
              <p className="text-[10px] text-zinc-400">Jupiter</p>
            </div>
          </div>
        )}
      </section>

      {/* CARD 3: WEEKLY EXECUTION ORDERS (TOP-N) */}
      <section className="rounded-2xl bg-[#0B0D11] border border-white/10 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Wallet className="w-4 h-4 text-emerald-400" />
            Týždenné nákupné príkazy
          </h2>
          {scoring.coreBtcFloorEnforced && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              100 % Core BTC podlaha
            </span>
          )}
        </div>

        {execution.sanityBlocked ? (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Výpočet príkazov je pozastavený — najprv over živé trhové dáta.</span>
          </div>
        ) : execution.belowMinimumBudget || execution.orders.length === 0 ? (
          <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 text-xs text-zinc-300">
            {execution.droppedAssetsSk[0] ?? 'Zadaj týždenný vklad aspoň $15 pre výpočet príkazov.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {execution.orders.map((order) => {
              const limitKey = `limit-${order.asset.symbol}`;
              return (
                <div
                  key={order.asset.symbol}
                  className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-white">
                          {order.redirectedToSusds ? 'sUSDS (z BTC)' : order.asset.symbol}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300">
                          {order.redirectedToSusds ? 'ARBITRUM' : order.asset.network}
                        </span>
                        <span className="text-[10px] text-zinc-400">
                          {order.asset.executionTicker} · {order.asset.dexVenue}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">{order.limitNoteSk}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-base font-extrabold text-emerald-300 data-value">
                        {formatUsd(order.totalUsd, 2)}
                      </p>
                      <p className="text-[10px] text-zinc-400 data-value">
                        Váha {order.normalizedWeightPct.toFixed(1)} %
                      </p>
                    </div>
                  </div>

                  {order.nasdaqWaiting && (
                    <div className="rounded-lg bg-amber-500/15 border border-amber-500/35 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      ČAKÁ NA OTVORENIE NASDAQ (15:30 – 22:00 CET)
                    </div>
                  )}

                  {/* Market vs 7D Limit Split Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMarketBuy({
                          symbol: order.executionSymbol,
                          suggestedUsd: order.marketUsd,
                          spotPriceUsd:
                            order.redirectedToSusds
                              ? (market?.payload?.assets?.sUSDS?.price_usd ?? 1)
                              : order.spotPriceUsd,
                          deductFromReserveUsd:
                            execution.boostFromReserveUsd > 0
                              ? Number(
                                  (
                                    (execution.boostFromReserveUsd * order.normalizedWeightPct) /
                                    100
                                  ).toFixed(2),
                                )
                              : 0,
                          note: order.redirectedToSusds
                            ? 'Presmerovaný Core BTC → sUSDS (S_BTC ≥ 72)'
                            : `Market nákup (${order.asset.dexVenue})`,
                        })
                      }
                      className="inline-flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs text-emerald-200 font-semibold"
                    >
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Zapísať Market
                      </span>
                      <span className="data-value">{formatUsd(order.marketUsd, 2)}</span>
                    </button>

                    {order.limitUsd > 0 && order.limitPriceUsd ? (
                      <button
                        type="button"
                        disabled={busyAction === limitKey}
                        onClick={() =>
                          runAction(limitKey, () =>
                            onCreateLimitOrder({
                              symbol: order.executionSymbol,
                              targetPriceUsd: order.limitPriceUsd!,
                              orderUsd: order.limitUsd,
                            }),
                          )
                        }
                        className="inline-flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-xs text-sky-200 font-semibold disabled:opacity-50"
                      >
                        <span className="truncate">
                          {busyAction === limitKey ? 'Zakladám…' : `Založiť 7D Limit @ ${formatPriceUsd(order.limitPriceUsd)}`}
                        </span>
                        <span className="data-value shrink-0">{formatUsd(order.limitUsd, 2)}</span>
                      </button>
                    ) : (
                      <div className="px-3 py-2 rounded-xl bg-white/[0.02] border border-white/5 text-[11px] text-zinc-500 flex items-center justify-center">
                        Bez limitného príkazu (100 % Market)
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {execution.droppedAssetsSk.length > 0 && (
              <p className="text-[11px] text-zinc-500">
                Vyradené pod min. objednávkou ($15 / $25 MSTRx): {execution.droppedAssetsSk.join(', ')}.
              </p>
            )}
          </div>
        )}

        {/* Expandable Dynamic Scoring Overview for all 9 DCA Assets */}
        <div className="pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={() => setShowAllScores((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-medium text-zinc-300 hover:text-white py-1"
          >
            <span>Dynamické skóre a brány (všetkých 9 DCA aktív)</span>
            {showAllScores ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showAllScores && (
            <div className="mt-2.5 space-y-2">
              <p className="text-[11px] text-purple-300 bg-purple-500/10 border border-purple-500/25 rounded-lg px-2.5 py-1.5">
                MSTRx pravidlo: {scoring.mstrCarveRuleSk}
              </p>
              {scoring.assets.map((row) => {
                const m = market?.payload?.assets?.[row.asset.symbol];
                return (
                  <div
                    key={row.asset.symbol}
                    className="rounded-xl bg-black/40 border border-white/10 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-white">{row.asset.symbol}</span>
                        <span className="text-[10px] text-zinc-500">{row.asset.category}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 data-value">
                        <span className="text-zinc-300">{formatPriceUsd(m?.price_usd)}</span>
                        <span
                          className={`font-bold ${
                            row.dynamicWeightPct > 0 ? 'text-emerald-300' : 'text-zinc-500'
                          }`}
                        >
                          {row.dynamicWeightPct.toFixed(1)} %
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>
                        Skóre: {row.rawScore.toFixed(0)} · Podiel: {row.currentSharePct.toFixed(1)} %
                        {row.asset.portfolioCapPct ? ` / ${row.asset.portfolioCapPct} %` : ''}
                      </span>
                      <span className="data-value">7D: {formatPct(m?.change_7d_pct, 1, true)}</span>
                    </div>
                    {row.blockedReasonSk && (
                      <p className="text-[10px] text-amber-300">{row.blockedReasonSk}</p>
                    )}
                    {row.valueTrapStatus === 'DAMPED_HALF' && (
                      <p className="text-[10px] text-amber-300">Value-Trap filter: tlmenie 0.5×</p>
                    )}
                    {row.macroDamperActive && (
                      <p className="text-[10px] text-sky-300">Makro tlmenie 0.5× (BTC pod 200W SMA)</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
