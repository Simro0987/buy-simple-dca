import type { AdvisorAssetDef, AdvisorSymbol, AssetNetwork, MarketCache } from '@/lib/advisorAssets';
import { atrLimitDepth } from '@/lib/phase9/atrLimit';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { ScoringEngineResult } from '@/lib/scoringEngine';

export type BrakeBoostMode =
  | 'BRAKE_50'
  | 'BRAKE_75'
  | 'NORMAL'
  | 'DEEP_BOOST_25'
  | 'DEEP_BOOST_50';

export interface ExecutionOrderLine {
  asset: AdvisorAssetDef;
  executionSymbol: AdvisorSymbol;
  redirectedToSusds: boolean;
  dynamicWeightPct: number;
  normalizedWeightPct: number;
  totalUsd: number;
  marketUsd: number;
  limitUsd: number;
  spotPriceUsd: number;
  atr14dUsd: number | null;
  limitPriceUsd: number | null;
  marketSplitPct: number;
  limitSplitPct: number;
  limitNoteSk: string;
  nasdaqWaiting: boolean;
}

export interface NetworkAllocationTotal {
  network: AssetNetwork;
  labelSk: string;
  venueSk: string;
  totalUsd: number;
}

export interface ExecutionPlanResult {
  sanityBlocked: boolean;
  belowMinimumBudget: boolean;
  weeklyInputUsd: number;
  mode: BrakeBoostMode;
  modeLabelSk: string;
  modeDescriptionSk: string;
  investedFromWeeklyUsd: number;
  savedToReserveUsd: number;
  boostFromReserveUsd: number;
  effectiveDeployUsd: number;
  krok0ReflowUsd: number;
  redirectCoreBtcToSusds: boolean;
  orders: ExecutionOrderLine[];
  droppedAssetsSk: string[];
  arbitrumTotalUsd: number;
  solanaTotalUsd: number;
  hyperevmTotalUsd: number;
  nearTotalUsd: number;
  networkTotals: NetworkAllocationTotal[];
}

export function buildWeeklyExecutionPlan(
  weeklyInputUsd: number,
  cashReserveUsd: number,
  market: MarketCache | null,
  cycle: CycleEvaluationResult,
  scoring: ScoringEngineResult,
): ExecutionPlanResult {
  const safeInput = Math.max(0, Number.isFinite(weeklyInputUsd) ? weeklyInputUsd : 0);
  const safeReserve = Math.max(0, Number.isFinite(cashReserveUsd) ? cashReserveUsd : 0);
  const fng = market?.fear_greed_index ?? null;
  const sBtc = cycle.sBtc;

  let mode: BrakeBoostMode = 'NORMAL';
  let modeLabelSk = 'ŠTANDARDNÉ DCA (100 %)';
  let modeDescriptionSk = 'Plné nasadenie týždenného vkladu bez zásahu do cash rezervy.';
  let investedFromWeeklyUsd = safeInput;
  let savedToReserveUsd = 0;
  let boostFromReserveUsd = 0;

  if (sBtc >= 75 || (fng !== null && fng > 80)) {
    mode = 'BRAKE_50';
    modeLabelSk = 'BRZDA 50 % (Prehriaty trh)';
    modeDescriptionSk = `S_BTC ${sBtc.toFixed(1)} ≥ 75 alebo F&G > 80 → investuj 50 % vkladu a 50 % odlož do cash rezervy.`;
    investedFromWeeklyUsd = safeInput * 0.5;
    savedToReserveUsd = safeInput * 0.5;
  } else if (sBtc >= 65 || (fng !== null && fng > 70)) {
    mode = 'BRAKE_75';
    modeLabelSk = 'BRZDA 75 % (Opatrnosť)';
    modeDescriptionSk = `S_BTC ${sBtc.toFixed(1)} ≥ 65 alebo F&G > 70 → investuj 75 % vkladu a 25 % odlož do cash rezervy.`;
    investedFromWeeklyUsd = safeInput * 0.75;
    savedToReserveUsd = safeInput * 0.25;
  } else if (sBtc < 15) {
    mode = 'DEEP_BOOST_50';
    modeLabelSk = 'DEEP BOOST +50 % (Extrémne dno)';
    boostFromReserveUsd = Math.min(safeReserve, Math.max(safeInput * 0.5, safeReserve * 0.2));
    modeDescriptionSk =
      boostFromReserveUsd > 0
        ? `S_BTC ${sBtc.toFixed(1)} < 15 → k 100 % vkladu pridaj $${boostFromReserveUsd.toFixed(0)} z cash rezervy.`
        : `S_BTC ${sBtc.toFixed(1)} < 15 → Deep Boost aktívny (cash rezerva je momentálne $0).`;
  } else if (sBtc < 20 || !cycle.above200wSma) {
    mode = 'DEEP_BOOST_25';
    modeLabelSk = 'DEEP BOOST +25 % (Pod 200W SMA / Hlboká hodnota)';
    boostFromReserveUsd = Math.min(safeReserve, Math.max(safeInput * 0.25, safeReserve * 0.1));
    modeDescriptionSk =
      boostFromReserveUsd > 0
        ? `S_BTC ${sBtc.toFixed(1)} < 20 alebo pod 200W SMA → k 100 % vkladu pridaj $${boostFromReserveUsd.toFixed(0)} z cash rezervy.`
        : `S_BTC ${sBtc.toFixed(1)} < 20 alebo pod 200W SMA → Deep Boost aktívny (cash rezerva je momentálne $0).`;
  }

  investedFromWeeklyUsd = Number(investedFromWeeklyUsd.toFixed(2));
  savedToReserveUsd = Number(savedToReserveUsd.toFixed(2));
  boostFromReserveUsd = Number(boostFromReserveUsd.toFixed(2));
  const effectiveDeployUsd = Number((investedFromWeeklyUsd + boostFromReserveUsd).toFixed(2));
  const redirectCoreBtcToSusds = sBtc >= 72;

  if (scoring.sanityBlocked || effectiveDeployUsd <= 0) {
    return {
      sanityBlocked: scoring.sanityBlocked,
      belowMinimumBudget: false,
      weeklyInputUsd: safeInput,
      mode,
      modeLabelSk,
      modeDescriptionSk,
      investedFromWeeklyUsd,
      savedToReserveUsd,
      boostFromReserveUsd,
      effectiveDeployUsd,
      krok0ReflowUsd: 0,
      redirectCoreBtcToSusds,
      orders: [],
      droppedAssetsSk: [],
      arbitrumTotalUsd: 0,
      solanaTotalUsd: 0,
      hyperevmTotalUsd: 0,
      nearTotalUsd: 0,
      networkTotals: [],
    };
  }

  // Iterative Top-N selection enforcing minOrderUsd ($25 MSTRx/BMNR, $15 others)
  let candidates = scoring.assets
    .filter((a) => a.dynamicWeightPct > 0)
    .map((a) => ({ ...a }));
  const droppedAssetsSk: string[] = [];

  while (candidates.length > 1) {
    const sumW = candidates.reduce((s, c) => s + c.dynamicWeightPct, 0);
    const violating = candidates.filter((c) => {
      const alloc = (effectiveDeployUsd * c.dynamicWeightPct) / sumW;
      return alloc < c.asset.minOrderUsd;
    });
    if (violating.length === 0) break;

    candidates.sort((a, b) => {
      if (a.dynamicWeightPct !== b.dynamicWeightPct) return a.dynamicWeightPct - b.dynamicWeightPct;
      if (a.asset.minOrderUsd !== b.asset.minOrderUsd) return b.asset.minOrderUsd - a.asset.minOrderUsd;
      return b.asset.displayOrder - a.asset.displayOrder;
    });
    const removed = candidates.shift()!;
    droppedAssetsSk.push(`${removed.asset.symbol} (pod min. $${removed.asset.minOrderUsd})`);
  }

  candidates.sort((a, b) => b.dynamicWeightPct - a.dynamicWeightPct);

  const finalSumW = candidates.reduce((s, c) => s + c.dynamicWeightPct, 0);
  const minSingleOrder = candidates[0]?.asset.minOrderUsd ?? 15;
  if (candidates.length === 1 && effectiveDeployUsd < minSingleOrder) {
    return {
      sanityBlocked: false,
      belowMinimumBudget: true,
      weeklyInputUsd: safeInput,
      mode,
      modeLabelSk,
      modeDescriptionSk,
      investedFromWeeklyUsd,
      savedToReserveUsd,
      boostFromReserveUsd,
      effectiveDeployUsd,
      krok0ReflowUsd: 0,
      redirectCoreBtcToSusds,
      orders: [],
      droppedAssetsSk: [
        `Rozpočet $${effectiveDeployUsd.toFixed(0)} je pod minimálnou objednávkou $${minSingleOrder} — odlož do cash rezervy.`,
      ],
      arbitrumTotalUsd: 0,
      solanaTotalUsd: 0,
      hyperevmTotalUsd: 0,
      nearTotalUsd: 0,
      networkTotals: [],
    };
  }

  const assetsMetrics = market?.payload?.assets;
  const orders: ExecutionOrderLine[] = [];
  let runningUsd = 0;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const normWeight = finalSumW > 0 ? (c.dynamicWeightPct / finalSumW) * 100 : 0;
    const totalUsd =
      i === candidates.length - 1
        ? Number(Math.max(0, effectiveDeployUsd - runningUsd).toFixed(2))
        : Number(((effectiveDeployUsd * normWeight) / 100).toFixed(2));
    runningUsd += totalUsd;

    const metrics = assetsMetrics?.[c.asset.symbol];
    const spotPriceUsd = metrics?.price_usd ?? 0;
    const atr14dUsd = metrics?.atr_14d_usd ?? null;
    const isBtc = c.asset.symbol === 'BTC';
    const isProxy = c.asset.category === 'PROXY';
    const redirected = isBtc && redirectCoreBtcToSusds;
    const executionSymbol: AdvisorSymbol = redirected ? 'sUSDS' : c.asset.symbol;

    let marketSplitPct = 60;
    let limitSplitPct = 40;
    let limitPriceUsd: number | null = null;
    let limitNoteSk = '60 % Market / 40 % 7D Limit (cena − 0.85× ATR)';

    if (redirected) {
      marketSplitPct = 100;
      limitSplitPct = 0;
      limitNoteSk = 'S_BTC ≥ 72 → Core BTC presmerované 100 % do sUSDS (Arbitrum)';
    } else if (isProxy) {
      marketSplitPct = 100;
      limitSplitPct = 0;
      limitNoteSk = c.nasdaqWaiting
        ? '100 % Market · ČAKÁ NA OTVORENIE NASDAQ/NYSE (15:30 – 22:00 CET)'
        : `100 % Market (${c.asset.dexVenue})`;
    } else {
      if (isBtc && metrics?.change_7d_pct !== null && metrics?.change_7d_pct !== undefined && metrics.change_7d_pct < -10) {
        marketSplitPct = 30;
        limitSplitPct = 70;
        limitNoteSk = 'BTC 7D < -10 % → 30 % Market / 70 % 7D Limit';
      }
      if (atr14dUsd !== null && atr14dUsd > 0 && spotPriceUsd > 0) {
        // Phase 9: depth from 14D ATR % (1.0 × ATR%, clamp 1.5–15 %) — higher ATR → deeper below spot
        const atrLim = atrLimitDepth(spotPriceUsd, atr14dUsd);
        limitPriceUsd = atrLim ? atrLim.limitPriceUsd : null;
        if (atrLim) limitNoteSk = `${limitNoteSk.replace(' (cena − 0.85× ATR)', '')} · ATR ${atrLim.atrPct.toFixed(2)} % → limit −${atrLim.depthPct.toFixed(2)} %`;
      } else {
        marketSplitPct = 100;
        limitSplitPct = 0;
        limitNoteSk = 'Chýba 14D ATR → 100 % Market';
      }
    }

    let marketUsd = Number(((totalUsd * marketSplitPct) / 100).toFixed(2));
    let limitUsd = Number((totalUsd - marketUsd).toFixed(2));

    if (limitUsd > 0 && limitUsd < 10) {
      marketUsd = totalUsd;
      limitUsd = 0;
      marketSplitPct = 100;
      limitSplitPct = 0;
      limitNoteSk = 'Limitná časť < $10 → zlúčené do 100 % Market';
      limitPriceUsd = null;
    }

    orders.push({
      asset: c.asset,
      executionSymbol,
      redirectedToSusds: redirected,
      dynamicWeightPct: c.dynamicWeightPct,
      normalizedWeightPct: Number(normWeight.toFixed(1)),
      totalUsd,
      marketUsd,
      limitUsd,
      spotPriceUsd,
      atr14dUsd,
      limitPriceUsd,
      marketSplitPct,
      limitSplitPct,
      limitNoteSk,
      nasdaqWaiting: c.nasdaqWaiting,
    });
  }

  let arbitrumTotalUsd = 0;
  let solanaTotalUsd = 0;
  let hyperevmTotalUsd = 0;
  let nearTotalUsd = 0;

  for (const o of orders) {
    const net: AssetNetwork = o.redirectedToSusds ? 'ARBITRUM' : o.asset.network;
    if (net === 'ARBITRUM') arbitrumTotalUsd += o.totalUsd;
    else if (net === 'SOLANA') solanaTotalUsd += o.totalUsd;
    else if (net === 'HYPEREVM') hyperevmTotalUsd += o.totalUsd;
    else if (net === 'NEAR') nearTotalUsd += o.totalUsd;
  }

  const rawNetworkTotals: NetworkAllocationTotal[] = [
    {
      network: 'ARBITRUM',
      labelSk: 'Arbitrum One',
      venueSk: 'CoW Swap / Matcha',
      totalUsd: Number(arbitrumTotalUsd.toFixed(2)),
    },
    {
      network: 'SOLANA',
      labelSk: 'Solana',
      venueSk: 'Jupiter',
      totalUsd: Number(solanaTotalUsd.toFixed(2)),
    },
    {
      network: 'HYPEREVM',
      labelSk: 'HyperCore / HyperEVM',
      venueSk: 'Hyperliquid Spot',
      totalUsd: Number(hyperevmTotalUsd.toFixed(2)),
    },
    {
      network: 'NEAR',
      labelSk: 'NEAR',
      venueSk: 'Ref / Rhea Finance',
      totalUsd: Number(nearTotalUsd.toFixed(2)),
    },
  ];
  const networkTotals = rawNetworkTotals.filter((n) => n.totalUsd > 0);

  const btcOrderLine = orders.find((o) => o.asset.symbol === 'BTC' && !o.redirectedToSusds);
  const krok0ReflowUsd =
    btcOrderLine && scoring.krok0ReflowWeightPct > 0
      ? Number(
          Math.min(
            btcOrderLine.totalUsd,
            (effectiveDeployUsd * scoring.krok0ReflowWeightPct) / 100,
          ).toFixed(2),
        )
      : 0;

  return {
    sanityBlocked: false,
    belowMinimumBudget: false,
    weeklyInputUsd: safeInput,
    mode,
    modeLabelSk,
    modeDescriptionSk,
    investedFromWeeklyUsd,
    savedToReserveUsd,
    boostFromReserveUsd,
    effectiveDeployUsd,
    krok0ReflowUsd,
    redirectCoreBtcToSusds,
    orders,
    droppedAssetsSk,
    arbitrumTotalUsd: Number(arbitrumTotalUsd.toFixed(2)),
    solanaTotalUsd: Number(solanaTotalUsd.toFixed(2)),
    hyperevmTotalUsd: Number(hyperevmTotalUsd.toFixed(2)),
    nearTotalUsd: Number(nearTotalUsd.toFixed(2)),
    networkTotals,
  };
}
