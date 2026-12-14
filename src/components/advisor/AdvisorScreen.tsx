import { nuplBandSk, nuplFromMvrv } from '@/lib/phase85/nupl';
import { OrderExecutionBlock } from '@/components/phase9/OrderExecutionBlock';
import { ADVISOR_ASSETS } from '@/lib/advisorAssets';
import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Newspaper,
  PiggyBank,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type {
  AdvisorSymbol,
  AdvisorTransaction,
  AiBriefingRow,
  AssetNetwork as NetworkId,
  MarketCache,
  SystemState,
} from '@/lib/advisorAssets';
import { getMarketCacheTimestamp } from '@/lib/advisorMarketSync';
import { computeSmartVsPlainDca, computeStakingAndLevels } from '@/lib/portfolioAnalytics';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { CapitulationEngineResult } from '@/lib/capitulationEngine';
import type { ScoringEngineResult } from '@/lib/scoringEngine';
import type { ExecutionPlanResult } from '@/lib/executionEngine';
import { formatAmmoPace, syncAmmoPaceText, type VaultEngineResult } from '@/lib/vaultEngine';
import { mvrvTone, pickMvrv, readRealizedLastKnown, writeRealizedLastKnown } from '@/lib/phase6/mvrv';
import { useMarketBreadth } from '@/hooks/useMarketBreadth';
import { altseasonTone } from '@/lib/phase7/altseason';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import { computeBtcBuySplit } from '@/lib/leverageEngine';
import type { SentinelSummary } from '@/lib/sentinelEngine';
import type { DailyQuotaResult } from '@/lib/briefingSanitizer';
import type { BriefingUnconfiguredPreview } from '@/hooks/useAdvisorState';
import type { NewsRadarResponse } from '@/lib/newsRadar';
import type { MarketBuyDraft } from '@/components/advisor/RecordMarketBuyModal';
import { formatDateSk, formatPct, formatPriceUsd, formatUsd } from '@/components/advisor/formatters';
import { CopyPill, NetworkBadge, formatDotDecimal } from '@/components/advisor/TerminalPrimitives';
import { NewsCarousel } from '@/components/phase1/NewsCarousel';
import { useLiveApy } from '@/components/phase1/useLiveApy';
import { AssetLiveTags } from '@/components/phase1/AssetLiveTags';
import { RoutesPanel } from '@/components/phase2/RoutesPanel';
import { ASSET_ROUTE_TOKENS, type NetworkId as RouteNetworkId } from '@/engines/curatorEngine';
import { atrLimitDiscountPct } from '@/lib/phase1/format';
import { formatMnav } from '@/lib/phase1/lastKnown';
import { TokenLogo } from '@/components/TokenLogo';

interface Props {
  /** Phase 8.5 — crypto engine orders (min-buy consolidated) and budget */
  cryptoOrders?: Array<{ symbol: string; usd: number }> | null;
  cryptoBudgetUsd?: number | null;
  /** Phase 9 — journal writer for real (non dry-run) API spot buys */
  onApiTradeJournal?: (t: { orderSymbol: string; qty: number; priceUsd: number; totalUsd: number; note: string }) => Promise<void> | void;
  systemState: SystemState;
  market: MarketCache | null;
  transactions: AdvisorTransaction[];
  activeDcaSymbols: AdvisorSymbol[];
  isStale: boolean;
  syncError: string | null;
  weeklyBudgetUsd: number;
  onChangeWeeklyBudget: (val: number) => void;
  cycle: CycleEvaluationResult;
  capitulation: CapitulationEngineResult;
  leverage: DefiSaverLeverageResult;
  portfolio: PortfolioAndRotationResult;
  scoring: ScoringEngineResult;
  execution: ExecutionPlanResult;
  vault: VaultEngineResult;
  sentinelSummary: SentinelSummary;
  latestBriefing: AiBriefingRow | null;
  briefingQuota: DailyQuotaResult;
  briefingUnconfigured: BriefingUnconfiguredPreview | null;
  generatingBriefing: boolean;
  briefingError: string | null;
  newsRadar: NewsRadarResponse | null;
  loadingNewsRadar: boolean;
  onRefreshNewsRadar: () => Promise<unknown>;
  onGenerateBriefing: () => Promise<unknown>;
  onOpenMarketBuy: (draft: MarketBuyDraft) => void;
  onCreateLimitOrder: (params: {
    symbol: MarketBuyDraft['symbol'];
    targetPriceUsd: number;
    orderUsd: number;
  }) => Promise<void>;
  onSaveBrakeToReserve: (usd: number) => Promise<void>;
  onRecordVaultDripOut: (amountUsd: number) => Promise<void>;
  onRecordVaultDripIn: (params: { fromSusdsUsd: number; fromGldxUsd: number }) => Promise<void>;
}

const ZONE_PILL_CLASSES: Record<CycleEvaluationResult['zone']['tone'], string> = {
  emerald: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28',
  teal: 'bg-teal-500/12 text-teal-300 border-teal-500/28',
  sky: 'bg-sky-400/12 text-sky-300 border-sky-400/28',
  slate: 'bg-white/[0.06] text-zinc-200 border-white/[0.12]',
  amber: 'bg-amber-500/12 text-amber-300 border-amber-500/28',
  orange: 'bg-orange-500/12 text-orange-300 border-orange-500/28',
  red: 'bg-rose-500/12 text-rose-300 border-rose-500/28',
};

const ZONE_GLOW_CLASSES: Record<CycleEvaluationResult['zone']['tone'], string> = {
  emerald: 'from-emerald-500/[0.08] via-transparent to-transparent',
  teal: 'from-teal-500/[0.08] via-transparent to-transparent',
  sky: 'from-sky-500/[0.08] via-transparent to-transparent',
  slate: 'from-white/[0.04] via-transparent to-transparent',
  amber: 'from-amber-500/[0.08] via-transparent to-transparent',
  orange: 'from-orange-500/[0.08] via-transparent to-transparent',
  red: 'from-rose-500/[0.09] via-transparent to-transparent',
};

type NetworkFilterTab = 'ALL' | 'ARBITRUM' | 'SOLANA';

/** Networks of the base advisor universe (Arbitrum · Solana · Hyperliquid) — no new-network gas note there. */
const ROUTE_USED_NETWORKS: ReadonlySet<RouteNetworkId> = new Set<RouteNetworkId>(['ARBITRUM', 'SOLANA', 'HYPERLIQUID']);

export function AdvisorScreen({
  cryptoOrders,
  cryptoBudgetUsd,
  onApiTradeJournal,
  systemState,
  market,
  transactions,
  activeDcaSymbols,
  isStale,
  syncError,
  weeklyBudgetUsd,
  onChangeWeeklyBudget,
  cycle,
  capitulation,
  leverage,
  portfolio,
  scoring,
  execution,
  vault,
  sentinelSummary,
  latestBriefing,
  briefingQuota,
  briefingUnconfigured,
  generatingBriefing,
  briefingError,
  newsRadar,
  loadingNewsRadar,
  onRefreshNewsRadar,
  onGenerateBriefing,
  onOpenMarketBuy,
  onCreateLimitOrder,
  onSaveBrakeToReserve,
  onRecordVaultDripOut,
  onRecordVaultDripIn,
}: Props) {
  const [showAllScores, setShowAllScores] = useState(false);
  const [sentinelOpen, setSentinelOpen] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [headlinesOpen, setHeadlinesOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [budgetText, setBudgetText] = useState<string>(String(weeklyBudgetUsd));
  const [networkTab, setNetworkTab] = useState<NetworkFilterTab>('ALL');
  const [expandedSitoSymbol, setExpandedSitoSymbol] = useState<string | null>(null);
  const { tags: apyTags } = useLiveApy();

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
  // Phase 7: Altcoin Season Index (Top-50 vs BTC, 90D) + BTC dominance — free sources, last known fallback
  const breadth = useMarketBreadth();
  // Phase 6: MVRV = BTC / on-chain Realized Price (last known realized price as fallback, never the 200W SMA)
  const mvrv = useMemo(
    () => pickMvrv(market?.btc_price_usd, market?.btc_realized_price, market?.mvrv_source, readRealizedLastKnown(), Date.now()),
    [market?.btc_price_usd, market?.btc_realized_price, market?.mvrv_source],
  );
  useEffect(() => {
    if (mvrv.next && !mvrv.isLastKnown) writeRealizedLastKnown(mvrv.next);
  }, [mvrv]);
  const activeMacroShield =
    briefingUnconfigured?.macroShieldActive ?? latestBriefing?.macro_shield_active ?? false;
  const activeMacroReasons =
    briefingUnconfigured?.macroShieldReasons ?? latestBriefing?.macro_shield_reasons ?? [];
  const activeSanitizedHeadlines =
    briefingUnconfigured?.sanitizedHeadlines ?? latestBriefing?.sanitized_headlines ?? [];

  // Live status pill freshness tiers (< 6h OK, 6-24h OLDER, > 24h STALE)
  const marketTs = getMarketCacheTimestamp(market);
  const ageHours = marketTs !== null ? (Date.now() - marketTs) / 3600000 : Infinity;
  const dataPillState: 'OK' | 'OLDER' | 'STALE' =
    !market?.btc_price_usd || ageHours > 24
      ? 'STALE'
      : ageHours > 6
        ? 'OLDER'
        : 'OK';

  const fearGreedVal = market?.fear_greed_index ?? null;
  const fearGreedToneClass =
    fearGreedVal === null
      ? 'text-zinc-300'
      : fearGreedVal < 25
        ? 'text-rose-400'
        : fearGreedVal <= 55
          ? 'text-amber-400'
          : 'text-emerald-400';

  const aaveApyVal = leverage.aaveUsdcBorrowApy;
  const aavePillClass =
    aaveApyVal === null
      ? 'border-white/[0.08] bg-[#0F131A]/85 text-zinc-300'
      : aaveApyVal > 10
        ? 'border-rose-500/35 bg-rose-500/12 text-rose-300'
        : 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300';

  const sBtcMarkerPct = Math.max(0, Math.min(100, cycle.sBtc));
  // Phase 8.5: tickets use the crypto engine budget (min-buy consolidated), not the full weekly deposit
  const effectiveOrders = useMemo(() => {
    if (!cryptoOrders) return execution.orders;
    const byS = new Map(cryptoOrders.map((c) => [c.symbol, c.usd]));
    const out = execution.orders
      .filter((o) => byS.has(o.asset.symbol))
      .map((o) => {
        const total = byS.get(o.asset.symbol)!;
        const f = o.totalUsd > 0 ? total / o.totalUsd : 0;
        const marketUsd = Math.round(o.marketUsd * f * 100) / 100;
        return { ...o, totalUsd: total, marketUsd, limitUsd: Math.round((total - marketUsd) * 100) / 100 };
      });
    // crypto budget with no matching execution order (e.g. all orders are RWA) → one BTC ticket
    for (const c of cryptoOrders) {
      if (!out.some((o) => o.asset.symbol === c.symbol) && c.symbol === 'BTC') {
        const btc = ADVISOR_ASSETS.find((x) => x.symbol === 'BTC');
        const px = market?.btc_price_usd ?? 0;
        if (btc) out.push({ asset: btc, executionSymbol: 'BTC', redirectedToSusds: false, dynamicWeightPct: 100, normalizedWeightPct: 100, totalUsd: c.usd, marketUsd: c.usd, limitUsd: 0, spotPriceUsd: px, atr14dUsd: null, limitPriceUsd: null, marketSplitPct: 100, limitSplitPct: 0, limitNoteSk: 'Krypto engine', nasdaqWaiting: false });
      }
    }
    const sum = out.reduce((a, o) => a + o.totalUsd, 0);
    return out.map((o) => ({ ...o, normalizedWeightPct: sum > 0 ? (o.totalUsd / sum) * 100 : 0 }));
  }, [execution.orders, cryptoOrders, market?.btc_price_usd]);

  const pausedAltcoins = useMemo(
    () => scoring.assets.filter((row) => row.asset.symbol !== 'BTC' && row.dynamicWeightPct <= 0),
    [scoring.assets],
  );

  // Krok 0 Macro Reflow into CORE (BTC): exact USD redirected from paused Satellites / High-Beta
  const btcUnder200wSma = scoring.krok0MacroGateClosed;
  const krok0ReflowUsd = execution.krok0ReflowUsd;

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

  const networkTotalsMap = useMemo(() => {
    const map: Record<'ARBITRUM' | 'SOLANA', number> = {
      ARBITRUM: 0,
      SOLANA: 0,
    };
    for (const o of effectiveOrders) {
      const effNet: NetworkId = o.redirectedToSusds ? 'ARBITRUM' : o.asset.network;
      const bucket: 'ARBITRUM' | 'SOLANA' = effNet === 'ARBITRUM' ? 'ARBITRUM' : 'SOLANA';
      map[bucket] += o.totalUsd;
    }
    return map;
  }, [effectiveOrders]);

  const visibleOrders = useMemo(() => {
    if (networkTab === 'ALL') return effectiveOrders;
    return effectiveOrders.filter((o) => {
      const effNet: NetworkId = o.redirectedToSusds ? 'ARBITRUM' : o.asset.network;
      const bucket: 'ARBITRUM' | 'SOLANA' = effNet === 'ARBITRUM' ? 'ARBITRUM' : 'SOLANA';
      return bucket === networkTab;
    });
  }, [effectiveOrders, networkTab]);

  return (
    <div className="space-y-5">
      {/* Emergency Top Crimson Banner if ANY Sentinel check is CRITICAL */}
      {sentinelSummary.overallSeverity === 'CRITICAL' && (
        <div className="rounded-2xl border border-rose-500/45 bg-rose-500/12 backdrop-blur-md p-4 text-xs text-rose-100 space-y-1.5 shadow-lg">
          <div className="flex items-center gap-2 font-semibold text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span>KRITICKÝ EXPLOIT SENTINEL ALERT — OKAMŽITE PREVERIŤ!</span>
          </div>
          {sentinelSummary.criticalAlerts.map((a) => (
            <p key={a.protocol_key} className="text-rose-100/90">
              • <strong>{a.protocol_label}:</strong> {a.message}
            </p>
          ))}
        </div>
      )}

      {/* Global API Sanity / Stale Warning */}
      {(syncError || isStale || market?.sanity_status === 'VERIFY_DATA') && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {syncError
                ? 'OVERIŤ DÁTA — Chyba načítania API'
                : isStale
                  ? 'UPOZORNENIE: Trhové dáta sú staršie než 12 hodín'
                  : 'OVERIŤ DÁTA — Niektoré API ceny vyžadujú kontrolu'}
            </span>
          </div>
          {syncError && <p className="text-rose-200/90">{syncError}</p>}
          {market?.sanity_warnings?.slice(0, 3).map((w, i) => (
            <p key={i} className="text-rose-200/80">
              • {w}
            </p>
          ))}
        </div>
      )}

      {/* BENTO ROW 1: Asymmetric 12-Col Grid (Hero Teplomer 7 cols + Telemetry/Sentinel/AI 5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* 2. HERO CARD: BTC CYCLE TEPLOMER (S_BTC) — 7 Bento Columns */}
      <section className="lg:col-span-7 obsidian-card relative overflow-hidden p-4 sm:p-5 space-y-4">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b ${ZONE_GLOW_CLASSES[cycle.zone.tone]}`}
        />

        {/* Top Row: Pulse + Title on left; Regime badge + Pivot/ATH metadata on right */}
        <div className="relative flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-sm font-medium text-zinc-200 tracking-tight">
              BTC Cycle Teplomer (S_BTC)
            </h2>
          </div>

          <div className="text-right shrink-0 space-y-1">
            <span
              className={`inline-block text-[10px] font-semibold tracking-wider px-2.5 py-0.5 rounded-full border ${
                cycle.phase === 'BEAR_MARKET'
                  ? 'bg-rose-500/12 text-rose-300 border-rose-500/30'
                  : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
              }`}
            >
              {cycle.phase}
            </span>
            <p className="text-[10px] text-zinc-400 data-value whitespace-nowrap">
              {cycle.weeksSincePivot.toFixed(1)} týž. od pivotu · ATH -{cycle.drawdownFromAthPct.toFixed(1)} %
            </p>
          </div>
        </div>

        {/* Main Score Row: Wealthfolio hero score + colored Slovak zone pill */}
        <div className="relative flex items-center gap-3 flex-wrap">
          <span className="text-4xl font-semibold text-white tracking-tight data-value leading-none">
            {cycle.sBtc.toFixed(1)}
          </span>
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${ZONE_PILL_CLASSES[cycle.zone.tone]}`}
          >
            {cycle.zone.titleSk}
          </span>
        </div>

        {/* Protective BTC Accumulation Shield Banner (deterministic NO_SELL_LOCK) */}
        {cycle.noSellLock && (
          <div
            data-testid="accumulation-shield-banner"
            className="relative bg-emerald-500/[0.08] border border-emerald-500/25 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-100"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold text-emerald-200">
                Ochranný štít akumulácie (HODL režim)
              </p>
              <p className="text-[11px] text-emerald-200/80 leading-snug">
                Trh je v zóne hlbokej hodnoty (S_BTC {cycle.sBtc.toFixed(1)} · -{cycle.drawdownFromAthPct.toFixed(1)} % od ATH). Predaj a odliv BTC sú automaticky uzamknuté na ochranu pozície.
              </p>
            </div>
          </div>
        )}

        {/* 6-Segment Horizontal Thermometer Bar (0 to 100) + Glowing White Tick */}
        <div className="relative space-y-2 pt-0.5">
          <div className="relative py-1">
            <div
              data-testid="teplomer-bar"
              className="grid grid-cols-6 gap-1 h-2.5 rounded-full overflow-hidden bg-[#111620] p-[1px]"
            >
              <div className="rounded-l-full bg-emerald-500/90" />
              <div className="bg-green-500/85" />
              <div className="bg-purple-500/85" />
              <div className="bg-amber-400/90" />
              <div className="bg-orange-500/90" />
              <div className="rounded-r-full bg-rose-500/90" />
            </div>
            <div
              aria-label={`Pozícia S_BTC ${cycle.sBtc.toFixed(1)}`}
              style={{ left: `calc(${sBtcMarkerPct}% - 2px)` }}
              className="absolute top-0 bottom-0 w-1 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.95)] ring-1 ring-[#07090D] pointer-events-none"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-zinc-500 font-medium">
            <span>0 · Kapitulácia</span>
            <span>50 · Normál</span>
            <span>100 · Bublina</span>
          </div>
        </div>

        {/* 3 Equal-Width Elevated Metric Tiles (zero truncation on 390px) */}
        <div data-testid="teplomer-subscores" className="relative grid grid-cols-3 gap-1.5 sm:gap-2">
          <div className="obsidian-tile px-1.5 sm:px-2.5 py-2.5 text-center">
            <div className="text-[10px] sm:text-[11px] tracking-tight leading-tight text-zinc-400 whitespace-nowrap">
              Valuácia ({fearGreedVal !== null ? 50 : 55} %)
            </div>
            <div className="text-base font-semibold text-white data-value mt-1">
              {cycle.pValuation.toFixed(0)}
            </div>
          </div>
          <div className="obsidian-tile px-1.5 sm:px-2.5 py-2.5 text-center">
            <div className="text-[10px] sm:text-[11px] tracking-tight leading-tight text-zinc-400 whitespace-nowrap">
              Momentum ({fearGreedVal !== null ? 30 : 35} %)
            </div>
            <div className="text-base font-semibold text-white data-value mt-1">
              {cycle.pMomentum.toFixed(0)}
            </div>
          </div>
          <div className="obsidian-tile px-1.5 sm:px-2.5 py-2.5 text-center">
            <div className="text-[10px] sm:text-[11px] tracking-tight leading-tight text-zinc-400 whitespace-nowrap">
              Čas (10 %)
            </div>
            <div className="text-base font-semibold text-white data-value mt-1">
              {cycle.pTime.toFixed(0)}
            </div>
          </div>
        </div>

        {/* 1-sentence cyclic instruction */}
        <div className="obsidian-tile p-3.5 space-y-1.5">
          <p className="text-xs leading-relaxed text-zinc-200 font-medium">
            {syncAmmoPaceText(cycle.zone.instructionSk, drip)}
          </p>
          <p className="text-[11px] text-zinc-400">
            Páka Aave V3: <span className="text-zinc-200">{leverage.targetReasonSk}</span>
          </p>
        </div>

        {/* WEEKLY VAULT DRIP ACTION IN USD */}
        <div
          className={`rounded-xl border p-3.5 space-y-2 ${
            drip.direction === 'DRIP_OUT'
              ? 'bg-orange-500/10 border-orange-500/25'
              : drip.direction === 'DRIP_IN'
                ? 'bg-emerald-500/10 border-emerald-500/25'
                : 'bg-[#111620] border-white/[0.05]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="obsidian-kicker">
                Týždenná akcia 80/20 Trezoru (ARB WBTC ↔ Munícia)
              </p>
              <p className="text-xs font-medium text-white">{drip.headlineSk}</p>
            </div>
            {drip.acceleratorBadgeSk && (
              <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {drip.acceleratorBadgeSk}
              </span>
            )}
            {drip.stopBadgeSk && (
              <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                {drip.stopBadgeSk}
              </span>
            )}
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed">{drip.detailSk}</p>

          {drip.deleverageCalloutSk && (
            <div className="rounded-lg bg-amber-500/12 border border-amber-500/30 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
              {drip.deleverageCalloutSk}
            </div>
          )}

          {drip.direction === 'DRIP_OUT' && drip.amountUsd > 0 && !cycle.noSellLock && !drip.stoppedBy20PctFloor && (
            <button
              type="button"
              disabled={busyAction === 'drip_out'}
              onClick={() => runAction('drip_out', () => onRecordVaultDripOut(drip.amountUsd))}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#05080A] font-semibold text-xs disabled:opacity-50 transition"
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
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080A] font-semibold text-xs disabled:opacity-50 transition"
            >
              <ArrowDownRight className="w-4 h-4" />
              {busyAction === 'drip_in'
                ? 'Zapisujem prítok…'
                : `Zapísať prítok (${formatUsd(drip.amountUsd, 0)} Munícia → ARB WBTC)`}
            </button>
          )}
        </div>

        {/* COMPACT RADAR DNA ROW */}
        <div className="obsidian-tile p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[11px] font-medium text-zinc-300">
              Radar dna · {capitulation.anchorLabel}:{' '}
              <span className="data-value text-white font-semibold">
                {formatPriceUsd(capitulation.anchorPriceUsd)}
              </span>
            </p>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`text-[11px] font-medium data-value whitespace-nowrap ${
                  capitulation.distancePct < 0 ? 'text-emerald-400' : 'text-zinc-300'
                }`}
              >
                Vzdialenosť: {formatPct(capitulation.distancePct, 1, true)}
              </span>
              {capitulation.acceleratorBadgeSk && (
                <span className="whitespace-nowrap text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {drip?.acceleratorBadgeSk ?? capitulation.acceleratorBadgeSk}
                </span>
              )}
            </div>
          </div>

          {capitulation.historicalLevels.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {capitulation.historicalLevels.map((lvl) => (
                <div
                  key={lvl.dropPct}
                  className={`rounded-lg px-2 py-2 border text-center ${
                    lvl.reached
                      ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-200'
                      : 'bg-[#0B0F17] border-white/[0.06] text-zinc-300'
                  }`}
                >
                  <p className="text-[10px] text-zinc-400 data-value">{lvl.dropPct} %</p>
                  <p className="text-xs font-semibold data-value mt-0.5">{formatPriceUsd(lvl.priceUsd)}</p>
                  <p className="text-[9px] text-zinc-500 truncate mt-0.5">
                    {lvl.dropPct === -13 ? 'vzorec 2020' : lvl.dropPct === -20 ? 'vzorec 2022' : '2018–2019'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* RIGHT BENTO COLUMN (5 cols): Live Telemetry + Exploit Sentinel + AI Briefing */}
      <div className="lg:col-span-5 space-y-4">
        {/* LIVE TELEMETRY BENTO CARD (8 compact JetBrains Mono pills) */}
        <section className="obsidian-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="obsidian-kicker">Živá telemetria trhu</p>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                dataPillState === 'OK'
                  ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300'
                  : dataPillState === 'OLDER'
                    ? 'border-amber-500/35 bg-amber-500/12 text-amber-300'
                    : 'border-rose-500/35 bg-rose-500/12 text-rose-300'
              }`}
            >
              {dataPillState === 'OK'
                ? '✓ DÁTA OK'
                : dataPillState === 'OLDER'
                  ? 'DÁTA STARŠIE'
                  : 'NEAKTUÁLNE DÁTA'}
            </span>
          </div>
          <div
            data-testid="advisor-status-pills"
            aria-label="Živý stav trhu"
            className="flex flex-wrap items-center gap-1.5"
          >
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400">
              <span>BTC</span>
              <strong className="text-white font-semibold data-value">
                {formatPriceUsd(market?.btc_price_usd)}
              </strong>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400">
              <span>200W SMA</span>
              <strong className="text-zinc-100 font-semibold data-value">
                {formatPriceUsd(market?.btc_200w_sma)}
              </strong>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400">
              <span>50D EMA</span>
              <strong className="text-zinc-100 font-semibold data-value">
                {formatPriceUsd(market?.btc_50d_ema)}
              </strong>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400">
              <span>F&amp;G</span>
              <strong className={`font-semibold data-value ${fearGreedToneClass}`}>
                {fearGreedVal !== null ? `${fearGreedVal}/100` : '—'}
              </strong>
            </div>

            <div
              data-testid="mvrv-pill"
              title={mvrv.isLastKnown ? 'BTC / Realized Price (posledná známa Realized Price)' : 'BTC / Realized Price (bitcoin-data.com)'}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] whitespace-nowrap ${
                mvrv.value === null
                  ? 'border-white/[0.08] bg-white/[0.04] text-zinc-400'
                  : mvrvTone(mvrv.value) === 'GREEN'
                    ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-300'
                    : mvrvTone(mvrv.value) === 'HOT'
                      ? 'border-orange-500/40 bg-orange-500/12 text-orange-300'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-300'
              }`}
            >
              <span>MVRV</span>
              <strong className="font-semibold data-value">
                {mvrv.value !== null ? `${mvrv.value.toFixed(2)}${mvrv.isLastKnown ? ' (posl. známa)' : ''}` : '—'}
              </strong>
            </div>

            <div
              data-testid="nupl-pill"
              title="NUPL = 1 − 1/MVRV (zobrazenie, nezapočítava sa do S_BTC)"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400 whitespace-nowrap"
            >
              <span>NUPL</span>
              <strong className="text-zinc-100 font-semibold data-value">
                {(() => {
                  const n = nuplFromMvrv(mvrv.value);
                  return n === null ? '—' : `${(n * 100).toFixed(1)} % · ${nuplBandSk(n)}`;
                })()}
              </strong>
            </div>

            <div
              data-testid="altseason-pill"
              title="Altcoin Season Index: % z Top-50 altcoinov (bez stablecoinov), ktoré za 90 dní prekonali BTC (CoinGecko + Binance)"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] whitespace-nowrap ${
                breadth.altseason.value === null
                  ? 'border-white/[0.08] bg-white/[0.04] text-zinc-400'
                  : altseasonTone(breadth.altseason.value) === 'BITCOIN_SEASON'
                    ? 'border-sky-500/30 bg-sky-500/12 text-sky-300'
                    : altseasonTone(breadth.altseason.value) === 'ALTCOIN_SEASON'
                      ? 'border-orange-500/40 bg-orange-500/12 text-orange-300'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-300'
              }`}
            >
              <span>Altseason</span>
              <strong className="font-semibold data-value">
                {breadth.altseason.value !== null ? `${breadth.altseason.value}${breadth.altseason.isLastKnown ? ' (posl. známa)' : ''}` : '—'}
              </strong>
            </div>

            <div
              data-testid="btcd-pill"
              title="BTC dominancia (CoinGecko /global)"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400 whitespace-nowrap"
            >
              <span>BTC.D</span>
              <strong className="text-zinc-100 font-semibold data-value">
                {breadth.btcDominance.value !== null ? `${breadth.btcDominance.value.toFixed(1)} %${breadth.btcDominance.isLastKnown ? ' (posl. známa)' : ''}` : '—'}
              </strong>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400">
              <span>MSTR mNAV</span>
              <strong className="text-zinc-100 font-semibold data-value">
                {formatMnav(market?.mstr_mnav, market?.mstr_mnav_is_last_known)}
              </strong>
            </div>

            <div
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium data-value ${aavePillClass}`}
            >
              {aaveApyVal !== null
                ? `Aave APY: ${aaveApyVal.toFixed(1).replace('.', ',')} %`
                : 'Aave APY: N/A'}
            </div>

            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                vault.solanaBridge.nasdaqOpen
                  ? 'border-emerald-500/28 bg-emerald-500/10 text-emerald-300'
                  : 'border-white/[0.08] bg-white/[0.04] text-zinc-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  vault.solanaBridge.nasdaqOpen ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
              />
              <span>{vault.solanaBridge.nasdaqOpen ? 'NASDAQ OTVORENÁ' : 'NASDAQ ZATVORENÁ'}</span>
            </div>

            <div className="inline-flex items-center gap-1 rounded-full border border-indigo-400/25 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-200 data-value">
              <span>Páka cieľ:</span>
              <strong>{leverage.targetLeverage.toFixed(2)}×</strong>
            </div>
          </div>
        </section>

      {/* 3A. COLLAPSIBLE EXPLOIT SENTINEL CARD */}
      <section className="obsidian-card overflow-hidden">
        <button
          type="button"
          onClick={() => setSentinelOpen((v) => !v)}
          className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 hover:bg-white/[0.02] transition"
        >
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck
              className={`w-4 h-4 shrink-0 ${
                sentinelSummary.overallSeverity === 'CRITICAL'
                  ? 'text-rose-400'
                  : sentinelSummary.overallSeverity === 'WARNING'
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            />
            <span
              data-testid="exploit-sentinel-title"
              className="text-sm font-medium text-zinc-100 whitespace-nowrap"
            >
              Exploit Sentinel
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              data-testid="exploit-sentinel-badge"
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border data-value whitespace-nowrap ${
                sentinelSummary.overallSeverity === 'CRITICAL'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                  : sentinelSummary.overallSeverity === 'WARNING'
                    ? 'bg-amber-500/12 text-amber-300 border-amber-500/30'
                    : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
              }`}
            >
              {sentinelSummary.checkedCount === 0
                ? `0/${sentinelSummary.totalProtocols} ČAKÁ`
                : sentinelSummary.overallSeverity === 'OK' &&
                    sentinelSummary.okCount === sentinelSummary.totalProtocols
                  ? `${sentinelSummary.okCount}/${sentinelSummary.totalProtocols} OK`
                  : `${sentinelSummary.okCount}/${sentinelSummary.totalProtocols} ${sentinelSummary.overallSeverity}`}
            </span>
            {sentinelOpen ? (
              <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            )}
          </div>
        </button>

        {sentinelOpen && (
          <div className="px-5 pb-4 pt-3 border-t border-white/[0.06] space-y-2">
            {sentinelSummary.alerts.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Klikni na „DÁTA OK / Obnoviť“ v hlavičke pre načítanie TVL a peg kontrol cez DefiLlama.
              </p>
            ) : (
              sentinelSummary.alerts.map((row) => (
                <div
                  key={row.protocol_key}
                  className="obsidian-tile px-3.5 py-2.5 flex items-start justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          row.severity === 'CRITICAL'
                            ? 'bg-rose-400'
                            : row.severity === 'WARNING'
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                      />
                      <span className="font-medium text-white">{row.protocol_label}</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">{row.message}</p>
                  </div>
                  <div className="text-right shrink-0 data-value text-[11px] text-zinc-300">
                    {row.tvl_usd !== null && <p>${(row.tvl_usd / 1e9).toFixed(2)}B</p>}
                    {row.tvl_change_24h_pct !== null && (
                      <p className={row.tvl_change_24h_pct < -10 ? 'text-amber-300' : 'text-zinc-400'}>
                        24h: {formatPct(row.tvl_change_24h_pct, 1, true)}
                      </p>
                    )}
                    {row.peg_deviation_pct !== null && (
                      <p className={Math.abs(row.peg_deviation_pct) > 0.75 ? 'text-amber-300' : 'text-emerald-400'}>
                        Peg: {formatPct(row.peg_deviation_pct, 2, true)}
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* 3B. COLLAPSIBLE AI TÝŽDENNÝ BRÍFING CARD */}
      <section data-testid="ai-briefing-card" className="obsidian-card overflow-hidden">
        <div className="p-4 sm:p-5 space-y-3">
          {/* Header Row: Full non-truncating title + tight quota pill & chevron */}
          <button
            type="button"
            onClick={() => setBriefingOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Brain className="w-4 h-4 text-emerald-400 shrink-0" />
              <span
                data-testid="ai-briefing-title"
                className="text-sm font-semibold text-white whitespace-nowrap"
              >
                AI Týždenný Brífing
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#111620] border border-white/[0.08] text-zinc-300 data-value whitespace-nowrap">
                {briefingQuota.remaining}/{briefingQuota.limit} dnes
              </span>
              {briefingOpen ? (
                <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
            </div>
          </button>

          {activeMacroShield && (
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-300 border border-amber-500/35">
                <ShieldAlert className="w-3 h-3" />
                MAKRO SHIELD AKTÍVNY
              </span>
            </div>
          )}

          {/* Primary CTA Button: Full-width bright emerald button */}
          <button
            type="button"
            disabled={generatingBriefing || !briefingQuota.allowed}
            onClick={async () => {
              setBriefingOpen(true);
              await onGenerateBriefing();
            }}
            className="w-full inline-flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-[#05080A] font-semibold text-xs rounded-xl py-3 px-4 transition shadow-[0_8px_24px_-10px_rgba(16,185,129,0.6)] disabled:opacity-40"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>{generatingBriefing ? 'Generujem AI Brífing…' : 'Vygenerovať AI Brífing'}</span>
          </button>
        </div>

        {briefingOpen && (
          <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-3 text-xs">
            {briefingError && (
              <div className="rounded-xl bg-rose-500/12 border border-rose-500/30 p-3 text-rose-200">
                {briefingError}
              </div>
            )}

            {briefingUnconfigured && (
              <div className="rounded-xl bg-sky-400/10 border border-sky-400/25 p-3 text-[11px] text-sky-200 leading-relaxed">
                AI Brífing čaká na nastavenie <code className="text-sky-300 font-semibold">AI_API_KEY</code> v Supabase Secrets (podporuje Venice AI, Gemini aj OpenRouter). Deterministický Makro Shield a sanitizované správy sú aktívne.
              </div>
            )}

            {activeMacroShield && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 p-3 space-y-1">
                <p className="text-xs font-semibold text-amber-300">MAKRO SHIELD AKTÍVNY</p>
                <p className="text-[11px] text-amber-100">
                  Katalyzátory: {activeMacroReasons.join(', ')}
                </p>
                <p className="text-[11px] text-amber-100/80">
                  Odporúčanie: Pri zvýšenej makro volatilite uprednostni 7D Limitné príkazy pred veľkými Market nákupmi.
                </p>
              </div>
            )}

            {activeSanitizedHeadlines.length > 0 && (
              <div className="obsidian-tile p-3 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setHeadlinesOpen((v) => !v)}
                  className="w-full flex items-center justify-between text-[11px] font-medium text-zinc-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Newspaper className="w-3.5 h-3.5 text-zinc-400" />
                    Overené správy ({activeSanitizedHeadlines.length})
                  </span>
                  {headlinesOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {headlinesOpen && (
                  <ul className="space-y-1.5 pt-2 border-t border-white/[0.05] text-[11px] text-zinc-300">
                    {activeSanitizedHeadlines.map((h, idx) => (
                      <li key={idx} className="leading-snug">
                        <span className="text-zinc-500">[{h.source}]</span> {h.title}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {latestBriefing ? (
              <div className="space-y-3">
                <p className="text-[10px] text-zinc-500 data-value">
                  Posledný brífing: {formatDateSk(latestBriefing.created_at)} · Model:{' '}
                  <span className="text-zinc-300">{latestBriefing.provider_model}</span>
                </p>

                {latestBriefing.summary_bullets.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-emerald-400">Zhrnutie (Read-Only analýza)</p>
                    <ul className="space-y-1 text-[11px] text-zinc-200 list-disc pl-4 leading-relaxed">
                      {latestBriefing.summary_bullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {latestBriefing.risk_warnings.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-amber-400">Bezpečnostné upozornenia</p>
                    <ul className="space-y-1 text-[11px] text-amber-100/90 list-disc pl-4 leading-relaxed">
                      {latestBriefing.risk_warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {latestBriefing.action_checklist.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-sky-400">Prednákupný checklist</p>
                    <ul className="space-y-1 text-[11px] text-zinc-200 list-decimal pl-4 leading-relaxed">
                      {latestBriefing.action_checklist.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              !briefingUnconfigured && (
                <p className="text-[11px] text-zinc-400">
                  Zatiaľ nebol vygenerovaný žiadny brífing. Stlač „Vygenerovať AI Brífing“ pre read-only zhrnutie a kontrolu Makro Shieldu.
                </p>
              )
            )}
          </div>
        )}
      </section>
      </div>
      </div>

      {/* BENTO ROW 2: DEDICATED LIVE WORLD & CRYPTO NEWS RADAR (0 API KEYS) */}
      <NewsCarousel
        newsRadar={newsRadar}
        loading={loadingNewsRadar}
        onRefresh={onRefreshNewsRadar}
      />

      {/* BENTO ROW 3: Asymmetric 12-Col Grid (Weekly Input 4 cols + Institutional Orders 8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* 4. SINGLE NUMERIC WEEKLY INPUT (ZERO SLIDERS!) + BRAKE/BOOST */}
      <section className="lg:col-span-4 obsidian-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="weekly-dca-input" className="text-sm font-medium text-zinc-200">
            Vklad na tento týždeň ($)
          </label>
          <span className="text-xs text-zinc-400 data-value">
            Rezerva: <strong className="text-sky-300">{formatUsd(systemState.cash_reserve_usd, 0)}</strong>
          </span>
        </div>

        <div className="space-y-2.5">
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500 font-medium data-value">
              $
            </span>
            <input
              id="weekly-dca-input"
              type="number"
              inputMode="decimal"
              min="0"
              step="10"
              value={budgetText}
              onChange={(e) => handleBudgetInput(e.target.value)}
              placeholder="200"
              className="w-full rounded-xl bg-[#111620] border border-white/[0.08] pl-8 pr-4 py-3 text-xl font-semibold text-white data-value focus:outline-none focus:border-emerald-500/60 transition"
            />
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[100, 200, 350, 500].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyPresetBudget(preset)}
                className={`py-2 rounded-xl text-xs font-medium data-value border transition ${
                  weeklyBudgetUsd === preset
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                    : 'bg-[#111620] text-zinc-400 border-white/[0.06] hover:text-zinc-200 hover:border-white/[0.12]'
                }`}
              >
                ${preset}
              </button>
            ))}
          </div>
        </div>

        <div className="obsidian-tile p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
              <Sparkles className="w-3.5 h-3.5" />
              {execution.modeLabelSk}
            </span>
            <span className="text-xs font-semibold text-white data-value">
              Na nákup: {formatUsd(execution.effectiveDeployUsd, 2)}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">{execution.modeDescriptionSk}</p>

          {execution.savedToReserveUsd > 0 && (
            <button
              type="button"
              disabled={busyAction === 'save_reserve'}
              onClick={() => runAction('save_reserve', () => onSaveBrakeToReserve(execution.savedToReserveUsd))}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-sky-400/12 hover:bg-sky-400/20 border border-sky-400/30 text-sky-300 text-xs font-medium transition"
            >
              <PiggyBank className="w-4 h-4" />
              {busyAction === 'save_reserve'
                ? 'Ukladám…'
                : `Uložiť prebytok Brzdy (${formatUsd(execution.savedToReserveUsd, 2)}) do cash rezervy`}
            </button>
          )}
        </div>
      </section>

      {/* 5. INSTITUTIONAL WEEKLY EXECUTION TICKETS (Týždenné nákupné príkazy) */}
      <section className="lg:col-span-8 obsidian-card p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-medium text-zinc-200 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-400 shrink-0" />
            Týždenné nákupné príkazy
          </h2>

          {scoring.coreBtcFloorEnforced && (
            <span className="text-[10px] font-medium px-2.5 py-0.5 rounded-full bg-amber-500/12 text-amber-300 border border-amber-500/28">
              100 % Core BTC podlaha
            </span>
          )}
        </div>

        {/* Clean Segmented Network Tabs (Všetky / Arbitrum One / Solana) with exact USD totals */}
        {!execution.sanityBlocked && !execution.belowMinimumBudget && execution.orders.length > 0 && (
          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#111620] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setNetworkTab('ALL')}
              className={`flex-1 min-w-[90px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                networkTab === 'ALL'
                  ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/28'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <span>Všetky</span>
              <span className="data-value text-[11px] opacity-90">
                {formatUsd(cryptoBudgetUsd ?? execution.effectiveDeployUsd, 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNetworkTab('ARBITRUM')}
              className={`flex-1 min-w-[115px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                networkTab === 'ARBITRUM'
                  ? 'bg-sky-400/12 text-sky-300 border border-sky-400/30'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
              <span>Arbitrum One</span>
              <span className="data-value text-[11px] opacity-90">
                {formatUsd(networkTotalsMap.ARBITRUM, 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNetworkTab('SOLANA')}
              className={`flex-1 min-w-[100px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition ${
                networkTab === 'SOLANA'
                  ? 'bg-purple-500/15 text-purple-300 border border-purple-400/30'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-purple-400 shrink-0" />
              <span>Solana</span>
              <span className="data-value text-[11px] opacity-90">
                {formatUsd(networkTotalsMap.SOLANA, 0)}
              </span>
            </button>
          </div>
        )}

        {execution.sanityBlocked ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
            <span>Výpočet príkazov je pozastavený — najprv over živé trhové dáta.</span>
          </div>
        ) : execution.belowMinimumBudget || execution.orders.length === 0 ? (
          <div className="obsidian-tile p-3.5 text-xs text-zinc-400">
            {execution.droppedAssetsSk[0] ?? 'Zadaj týždenný vklad aspoň $15 pre výpočet príkazov.'}
          </div>
        ) : visibleOrders.length === 0 ? (
          <div className="obsidian-tile p-4 text-xs text-zinc-400 text-center">
            Pre zvolenú sieť tento týždeň nie sú naplánované žiadne nákupné príkazy.
          </div>
        ) : (
          <div className="space-y-3">
            {visibleOrders.map((order) => {
              const limitKey = `limit-${order.asset.symbol}`;
              const effNet: NetworkId = order.redirectedToSusds ? 'ARBITRUM' : order.asset.network;
              const priceDecimals = order.limitPriceUsd && order.limitPriceUsd >= 100 ? 2 : 4;
              const btcSplit =
                order.asset.symbol === 'BTC' && !order.redirectedToSusds
                  ? computeBtcBuySplit({
                      buyUsd: order.marketUsd,
                      coldStorageBtc: portfolio.custody.coldStorageBtc,
                      netAaveBtc: portfolio.custody.netAaveBtc,
                      btcPriceUsd: market?.btc_price_usd ?? 0,
                    })
                  : null;

              return (
                <article
                  key={order.asset.symbol}
                  className="rounded-2xl bg-[#111620] border border-white/[0.06] p-4 space-y-3.5"
                >
                  {/* Ticket Header: Left token logo + symbol + network pill + category; Right bold total USD */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <TokenLogo
                        symbol={order.redirectedToSusds ? 'sUSDS' : order.asset.symbol}
                        size="md"
                        className="mt-0.5"
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-base font-semibold text-white tracking-tight">
                            {order.redirectedToSusds ? 'sUSDS (z BTC)' : order.asset.symbol}
                          </span>
                          <NetworkBadge network={effNet} />
                          <span className="text-[10px] font-medium uppercase tracking-wider px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-zinc-400">
                            {order.asset.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500">
                          {order.asset.executionTicker} · {order.asset.dexVenue} · {order.limitNoteSk}
                        </p>
                        <AssetLiveTags
                          apy={apyTags[order.redirectedToSusds ? 'sUSDS' : order.asset.symbol]}
                          lmtPct={atrLimitDiscountPct(
                            market?.payload?.assets?.[order.asset.symbol]?.atr_14d_usd,
                            market?.payload?.assets?.[order.asset.symbol]?.price_usd,
                          )}
                        />
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-lg font-semibold text-white data-value leading-tight">
                        {formatUsd(order.totalUsd, 2)}
                      </p>
                      <p className="text-[10px] text-zinc-400 data-value mt-0.5">
                        Váha {order.normalizedWeightPct.toFixed(1)} %
                      </p>
                    </div>
                  </div>

                  {/* Phase 4.12: Visible Krok 0 Reflow Banner on CORE (BTC) when altcoins are paused */}
                  {order.asset.symbol === 'BTC' && !order.redirectedToSusds && krok0ReflowUsd > 0 && (
                    <div
                      data-testid="krok0-reflow-banner"
                      className="rounded-xl bg-emerald-500/[0.09] border border-emerald-500/28 px-3 py-2 text-[11px] font-medium text-emerald-200 flex items-center gap-2"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        +{formatUsd(krok0ReflowUsd, 2)} presmerované zo Satelitov / High-Beta do CORE (BTC)
                      </span>
                    </div>
                  )}

                  {/* Phase 9: long-term holding target + venue switcher (deep links by network / trade-only spot API) */}
                  <OrderExecutionBlock
                    symbol={order.asset.symbol}
                    network={effNet}
                    redirectedToSusds={order.redirectedToSusds}
                    marketUsd={order.marketUsd}
                    limitUsd={order.limitUsd}
                    limitPriceUsd={order.limitPriceUsd}
                    onJournal={onApiTradeJournal}
                  />

                  {/* Phase 2 Curator: 3–5 best working non-KYC routes (lazy live quotes) */}
                  {!order.redirectedToSusds && ASSET_ROUTE_TOKENS[order.asset.symbol] && order.totalUsd > 0 && (
                    <RoutesPanel
                      target={{
                        network: ASSET_ROUTE_TOKENS[order.asset.symbol].network,
                        outAddress: ASSET_ROUTE_TOKENS[order.asset.symbol].address,
                        outDecimals: ASSET_ROUTE_TOKENS[order.asset.symbol].decimals,
                        hlSymbol: ASSET_ROUTE_TOKENS[order.asset.symbol].hlSymbol,
                      }}
                      inUsd={order.totalUsd}
                      usedNetworks={ROUTE_USED_NETWORKS}
                    />
                  )}

                  {/* Dynamic 67/33 BTC Custody Splitter Hint */}
                  {btcSplit && (
                    <div className="rounded-xl bg-sky-400/[0.08] border border-sky-400/20 px-3 py-2 flex items-center justify-between gap-2 flex-wrap text-[11px] text-sky-200">
                      <span className="data-value">
                        Cieľ 67/33: <strong>{formatUsd(btcSplit.coldUsd, 0)} Cold</strong> ·{' '}
                        <strong>{formatUsd(btcSplit.aaveWbtcUsd, 0)} Aave WBTC</strong>
                      </span>
                      {btcSplit.aaveWbtcUsd > 0 && (
                        <CopyPill
                          valueToCopy={formatDotDecimal(btcSplit.aaveWbtcUsd, 2)}
                          label="Kopírovať Aave"
                        />
                      )}
                    </div>
                  )}

                  {order.nasdaqWaiting && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] font-medium text-amber-200 flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>ČAKÁ NA OTVORENIE NASDAQ/NYSE (15:30 – 22:00 CET)</span>
                    </div>
                  )}

                  {/* Phase 4.13.1: Hide Prečo limit? on 100% Market cards (limitUsd <= 0); keep S1/R1 & Kde stakovať pills */}
                  {(() => {
                    const hints = computeStakingAndLevels({
                      symbol: order.asset.symbol,
                      spotPriceUsd: order.spotPriceUsd,
                      limitPriceUsd: order.limitPriceUsd,
                      market,
                    });
                    const hasLimitOrder = order.limitUsd > 0 && order.limitPriceUsd !== null;
                    return (
                      <div className="rounded-xl bg-[#0B0F17] border border-white/[0.05] px-3 py-2 space-y-1.5 text-[11px]">
                        {hasLimitOrder && (
                          <p
                            data-testid={`why-limit-${order.asset.symbol}`}
                            className="text-zinc-400 leading-snug"
                          >
                            <strong className="text-zinc-200">Prečo limit?</strong> {hints.whyLimitSk}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] data-value">
                          {hints.supportS1Usd !== null && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                              S1 Support: {formatPriceUsd(hints.supportS1Usd)}
                            </span>
                          )}
                          {hints.resistR1Usd !== null && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300">
                              R1 Resist: {formatPriceUsd(hints.resistR1Usd)}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-400/25 text-sky-300 font-sans">
                            Kde stakovať: {hints.venueSk}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Body: Institutional 2-Column Split — Market vs 7D Limit */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Column 1: Market Execution */}
                    <div className="rounded-xl bg-[#0B0F17] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="obsidian-kicker text-emerald-400/90">Market</span>
                          <span className="text-sm font-semibold text-white data-value">
                            {formatUsd(order.marketUsd, 2)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <CopyPill
                            valueToCopy={formatDotDecimal(order.marketUsd, 2)}
                            label="Kopírovať sumu"
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onOpenMarketBuy({
                            symbol: order.executionSymbol,
                            suggestedUsd: order.marketUsd,
                            spotPriceUsd: order.redirectedToSusds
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
                            coldAllocationUsd: btcSplit ? btcSplit.coldUsd : undefined,
                            aaveAllocationUsd: btcSplit ? btcSplit.aaveWbtcUsd : undefined,
                            note: order.redirectedToSusds
                              ? 'Presmerovaný Core BTC → sUSDS (S_BTC ≥ 72)'
                              : `Market nákup (${order.asset.dexVenue})`,
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080A] text-xs font-semibold transition"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {order.redirectedToSusds ? 'Zapísať do sUSDS' : 'Zapísať'}
                        </span>
                      </button>
                    </div>

                    {/* Column 2: 7D Limit Execution */}
                    <div className="rounded-xl bg-[#0B0F17] border border-white/[0.06] p-3 flex flex-col justify-between gap-2.5">
                      {order.limitUsd > 0 && order.limitPriceUsd ? (
                        <>
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="obsidian-kicker text-amber-400/90">7D Limit</span>
                              <span className="text-sm font-semibold text-white data-value">
                                {formatUsd(order.limitUsd, 2)}
                              </span>
                            </div>
                            <p className="text-[11px] text-zinc-400 data-value">
                              Cieľová cena:{' '}
                              <strong className="text-zinc-100">
                                {formatPriceUsd(order.limitPriceUsd)}
                              </strong>
                            </p>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <CopyPill
                                valueToCopy={formatDotDecimal(order.limitUsd, 2)}
                                label="Kopírovať sumu"
                              />
                              <CopyPill
                                valueToCopy={formatDotDecimal(order.limitPriceUsd, priceDecimals)}
                                label="Kopírovať cenu"
                              />
                            </div>
                          </div>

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
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold transition disabled:opacity-50"
                          >
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {busyAction === limitKey ? 'Zakladám…' : 'Založiť 7D Limit'}
                            </span>
                          </button>
                        </>
                      ) : (
                        <div className="h-full flex flex-col items-center justify-center text-center py-4 gap-1">
                          <span className="obsidian-kicker text-zinc-500">7D Limit</span>
                          <p className="text-[11px] text-zinc-500">100 % Market realizácia</p>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

            {execution.droppedAssetsSk.length > 0 && (
              <p className="text-[11px] text-zinc-500">
                Vyradené pod min. objednávkou ($15 / $25 PROXY): {execution.droppedAssetsSk.join(', ')}.
              </p>
            )}

            {/* Compact Collapsed Paused Altcoins with Expandable Sito (Krok 0–2) */}
            {pausedAltcoins.length > 0 && (
              <div data-testid="paused-altcoins-compact" className="pt-2 border-t border-white/[0.06] space-y-1.5">
                <p className="text-[11px] font-medium text-zinc-400">
                  Pozastavené altcoiny → presmerované do CORE (BTC) ({pausedAltcoins.length})
                </p>
                <div className="space-y-1.5">
                  {pausedAltcoins.map((row) => {
                    const isExpanded = expandedSitoSymbol === row.asset.symbol;
                    const m = market?.payload?.assets?.[row.asset.symbol];
                    return (
                      <div
                        key={row.asset.symbol}
                        className="rounded-xl bg-[#111620] border border-white/[0.05] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSitoSymbol(isExpanded ? null : row.asset.symbol)
                          }
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.02] transition"
                        >
                          <span className="flex items-center gap-2 min-w-0 text-left">
                            <TokenLogo symbol={row.asset.symbol} size="xs" />
                            <span className="min-w-0">
                              <strong className="block text-zinc-200">{row.asset.symbol}</strong>
                              <span className="block text-[10px] text-zinc-500 leading-tight">Pozastavené → do BTC</span>
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] text-sky-300 shrink-0">
                            <span>Sito (Krok 0–2)</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="px-3 pb-2.5 pt-1.5 border-t border-white/[0.05] text-[11px] text-zinc-400 space-y-1">
                            <p>
                              <strong className="text-zinc-200">Krok 0 (Makro brána):</strong>{' '}
                              {btcUnder200wSma
                                ? 'BTC pod 200W SMA — Satelity aj High-Beta pozastavené, kapitál presmerovaný do CORE BTC.'
                                : 'Makro brána otvorená.'}
                            </p>
                            {btcUnder200wSma && row.macroDamperActive ? (
                              <>
                                <p>
                                  <strong className="text-zinc-200">Krok 1:</strong> Nevyhodnotené (zlyhal KROK 0)
                                </p>
                                <p>
                                  <strong className="text-zinc-200">Krok 2:</strong> Nevyhodnotené (zlyhal KROK 0)
                                </p>
                              </>
                            ) : (
                              <>
                                <p>
                                  <strong className="text-zinc-200">Krok 1 (Skóre &amp; Value-Trap):</strong>{' '}
                                  Skóre {row.rawScore.toFixed(0)} · 7D {formatPct(m?.change_7d_pct, 1, true)} ·{' '}
                                  {row.blockedReasonSk || 'Pod váhovým prahom tohto týždňa.'}
                                </p>
                                <p>
                                  <strong className="text-zinc-200">Krok 2 (Cap &amp; Sieť):</strong>{' '}
                                  Aktuálny podiel {row.currentSharePct.toFixed(1)} %
                                  {scoring.capsPct?.[row.asset.symbol] != null
                                    ? ` / dynamický strop ${scoring.capsPct[row.asset.symbol]!.toFixed(1)} %`
                                    : ''}
                                </p>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Phase 4.12: Smart DCA vs Plain DCA Compact Card alongside 100% BTC Benchmark */}
            <div
              data-testid="advisor-smart-vs-plain"
              className="obsidian-tile p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div>
                <p className="font-semibold text-zinc-100">Smart DCA vs. Plain DCA</p>
                <p className="text-[11px] text-zinc-400">
                  {smartVsPlain.hasData
                    ? `Porovnanie po ${smartVsPlain.weeklyRecordsCount} týždenných záznamoch oproti naivnému rovnakému DCA.`
                    : 'Zobrazí sa automaticky po zapísaní prvého týždenného nákupu.'}
                </p>
              </div>
              {smartVsPlain.hasData && (
                <div className="flex items-center gap-2 data-value shrink-0">
                  <span className="text-zinc-300">{formatUsd(smartVsPlain.smartDcaValueUsd, 0)}</span>
                  <span className="text-zinc-500">vs</span>
                  <span className="text-zinc-400">{formatUsd(smartVsPlain.plainDcaValueUsd, 0)}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      smartVsPlain.smartAdvantageUsd >= 0
                        ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/12 text-rose-300 border-rose-500/30'
                    }`}
                  >
                    {formatPct(smartVsPlain.smartAdvantagePct, 1, true)}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Expandable Dynamic Scoring Overview */}
        <div className="pt-3 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => setShowAllScores((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-medium text-zinc-400 hover:text-zinc-100 py-1 transition"
          >
            <span>Dynamické skóre a brány (aktívnych {scoring.assets.length} DCA aktív)</span>
            {showAllScores ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          {showAllScores && (
            <div className="mt-3 space-y-2">
              <p className="text-[11px] text-purple-300 bg-purple-500/10 border border-purple-400/25 rounded-xl px-3 py-2">
                MSTRx pravidlo: {scoring.mstrCarveRuleSk}
              </p>
              {scoring.assets.map((row) => {
                const m = market?.payload?.assets?.[row.asset.symbol];
                return (
                  <div
                    key={row.asset.symbol}
                    className="obsidian-tile p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <TokenLogo symbol={row.asset.symbol} size="xs" />
                          <span className="font-semibold text-white">{row.asset.symbol}</span>
                          <NetworkBadge network={row.asset.network} />
                        </div>
                        <span data-testid={`score-category-${row.asset.symbol}`} className="mt-0.5 inline-block text-[10px] text-zinc-500">{row.asset.category}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 whitespace-nowrap data-value">
                        <span className="text-zinc-300">{formatPriceUsd(m?.price_usd)}</span>
                        <span
                          className={`font-semibold ${
                            row.dynamicWeightPct > 0 ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        >
                          {row.dynamicWeightPct.toFixed(1)} %
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-400 data-value">
                      <span>
                        Skóre: {row.rawScore.toFixed(0)} · Podiel: {row.currentSharePct.toFixed(1)} %
                        {scoring.capsPct?.[row.asset.symbol] != null ? ` / ${scoring.capsPct[row.asset.symbol]!.toFixed(1)} %` : ''}
                      </span>
                      <span>7D: {formatPct(m?.change_7d_pct, 1, true)}</span>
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
    </div>
  );
}
