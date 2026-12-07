import {
  resolveActiveDcaAssets,
  type AdvisorAssetDef,
  type AdvisorSymbol,
  type MarketCache,
} from '@/lib/advisorAssets';
import { clamp, type CycleEvaluationResult } from '@/lib/cycleEngine';
import { dynamicCapPct } from '@/lib/phase1/curves';
import { evaluateMstrx, type MstrxDecision } from '@/lib/phase1/macroGate';
import { interpolate } from '@/lib/phase1/curves';

export interface ScoredAssetResult {
  asset: AdvisorAssetDef;
  currentSharePct: number;
  eligible: boolean;
  blockedReasonSk: string | null;
  valueTrapStatus: 'NONE' | 'DAMPED_HALF' | 'BLOCKED';
  macroDamperActive: boolean;
  discountScore: number;
  inverseVolScore: number;
  trendScore: number;
  rawScore: number;
  effectiveScore: number;
  dynamicWeightPct: number;
  mstrCarvePctOfBtc: number;
  nasdaqWaiting: boolean;
}

export interface ScoringEngineResult {
  sanityBlocked: boolean;
  coreBtcFloorEnforced: boolean;
  krok0MacroGateClosed: boolean;
  krok0ReflowWeightPct: number;
  mstrMnav: number | null;
  mstrCarveRuleSk: string;
  mstrx: MstrxDecision;
  /** effective (smooth + damped) caps per symbol */
  capsPct: Record<string, number | null>;
  nasdaqOpen: boolean;
  assets: ScoredAssetResult[];
  bySymbol: Record<string, ScoredAssetResult>;
}

export function computeDynamicScores(
  market: MarketCache | null,
  cycle: CycleEvaluationResult,
  dcaSharesPct: Partial<Record<AdvisorSymbol, number>>,
  hasAnyDcaHoldings = true,
  activeSymbols?: readonly AdvisorSymbol[] | null,
  opts: { capsPct?: Record<string, number | null>; mnavLastKnown?: number | null } = {},
): ScoringEngineResult {
  const nasdaqOpen = market?.nasdaq_open ?? false;
  const mstrx0 = { mnavLive: market?.mstr_mnav ?? null, mnavLastKnown: opts.mnavLastKnown ?? null };
  const mstrMnav = (mstrx0.mnavLive && mstrx0.mnavLive > 0 ? mstrx0.mnavLive : null) ?? (mstrx0.mnavLastKnown && mstrx0.mnavLastKnown > 0 ? mstrx0.mnavLastKnown : null);
  const capFor = (a: AdvisorAssetDef): number | null =>
    opts.capsPct && a.symbol in opts.capsPct ? opts.capsPct[a.symbol] : dynamicCapPct(a.portfolioCapPct, cycle.sBtc);
  const capsPct: Record<string, number | null> = {};
  const assetsMap = market?.payload?.assets;

  const btcMetrics = assetsMap?.BTC;
  const sanityBlocked = !market || !btcMetrics || !btcMetrics.sanity_ok || !btcMetrics.price_usd;

  // Core BTC floor (50% / 52% hysteresis) uses Net Equity share from rotationEngine
  const coreBtcFloorEnforced = hasAnyDcaHoldings && cycle.btcFloorActive;

  // Krok 0 (BTC Macro Gate): closed whenever BTC < 200W SMA (or cycle hysteresis flags !above200wSma)
  // Phase 1: hysteresis lives in cycle.above200wSma (closes < SMA, re-opens > SMA × 1.02)
  const krok0MacroGateClosed = !cycle.above200wSma;
  const mstrx = evaluateMstrx({
    ...mstrx0,
    change7dPct: assetsMap?.MSTRx?.change_7d_pct ?? null,
    gateOpen: !krok0MacroGateClosed,
  });

  // Filter DCA assets strictly by active list (BTC permanently locked ON)
  const activeDcaAssets = resolveActiveDcaAssets(activeSymbols);

  const intermediate: ScoredAssetResult[] = [];
  const pausedByKrok0Map = new Map<string, number>();

  for (const asset of activeDcaAssets) {
    const metrics = assetsMap?.[asset.symbol];
    const currentSharePct = Number((dcaSharesPct[asset.symbol] ?? 0).toFixed(2));
    const isBtc = asset.symbol === 'BTC';
    const isMstr = asset.symbol === 'MSTRx';
    const isProxy = asset.category === 'PROXY';

    let eligible = true;
    let blockedReasonSk: string | null = null;
    let valueTrapStatus: 'NONE' | 'DAMPED_HALF' | 'BLOCKED' = 'NONE';
    let macroDamperActive = false;
    let pausedByMacroGate = false;
    const capPct = isMstr && mstrx.capPct !== null && mstrx.capPct > 0 ? mstrx.capPct : capFor(asset);
    capsPct[asset.symbol] = capPct;

    if (sanityBlocked || !metrics || !metrics.sanity_ok || !metrics.price_usd || metrics.price_usd <= 0) {
      eligible = false;
      blockedReasonSk = 'OVERIŤ DÁTA — nevalidná cena z API';
    } else if (coreBtcFloorEnforced && !isBtc) {
      eligible = false;
      blockedReasonSk = 'Podlaha Core BTC < 50 % (cieľ ≥ 52 %)';
    } else if (capPct !== null && currentSharePct >= capPct) {
      eligible = false;
      blockedReasonSk = `Dosiahnutý dynamický strop (${capPct.toFixed(1)} %) — nové DCA $0`;
    } else if (
      (asset.category === 'SATELLITE' || asset.category === 'HIGH_BETA' || (isProxy && !isMstr)) &&
      krok0MacroGateClosed
    ) {
      eligible = false;
      macroDamperActive = true;
      pausedByMacroGate = true;
      blockedReasonSk = 'Krok 0 (Makro brána): BTC pod 200W SMA → presmerované do CORE (BTC)';
    } else if (asset.category === 'HIGH_BETA' && !cycle.above50dEma) {
      eligible = false;
      macroDamperActive = true;
      pausedByMacroGate = true;
      blockedReasonSk = 'Makro brána: BTC pod 50D EMA → presmerované do CORE (BTC)';
    } else if (
      (asset.category === 'SATELLITE' || asset.category === 'HIGH_BETA') &&
      metrics.change_7d_pct !== null &&
      metrics.change_7d_pct <= -10
    ) {
      eligible = false;
      blockedReasonSk = `Falling-Knife Guard (${metrics.change_7d_pct.toFixed(1)} % / 7D ≤ -10 %)`;
    } else if (
      isProxy &&
      metrics.change_7d_pct !== null &&
      metrics.change_7d_pct <= -15
    ) {
      eligible = false;
      blockedReasonSk = `Falling-Knife Guard (${metrics.change_7d_pct.toFixed(1)} % / 7D ≤ -15 %)`;
    }

    // Compute 3 deterministic scoring components
    const discountScore = isBtc
      ? clamp(100 - cycle.pValuation, 0, 100)
      : metrics?.alt_btc_percentile_2y !== null && metrics?.alt_btc_percentile_2y !== undefined
        ? clamp(100 - metrics.alt_btc_percentile_2y, 0, 100)
        : 50;

    const vol = metrics?.volatility_pct ?? (isBtc ? 50 : 75);
    const inverseVolScore = clamp(100 - (Math.max(20, vol) - 20) * 0.65, 10, 100);

    let trendScore = 50;
    if (isBtc) {
      trendScore = cycle.above50dEma && cycle.above200wSma ? 85 : cycle.above200wSma ? 65 : 45;
    } else if (metrics?.price_btc && metrics?.alt_btc_20w_sma && metrics.alt_btc_20w_sma > 0) {
      const ratio = metrics.price_btc / metrics.alt_btc_20w_sma;
      trendScore = clamp(50 + (ratio - 1) * 100, 10, 100);
    }

    const rawScore = Number((0.5 * discountScore + 0.3 * inverseVolScore + 0.2 * trendScore).toFixed(2));
    // MSTRx is carved from Core BTC via mNAV; BMNR (when active) scores alongside eligible assets
    let effectiveScore = eligible && !isMstr ? rawScore : 0;

    const isValueTrapped =
      (asset.category === 'SATELLITE' || asset.category === 'HIGH_BETA') &&
      metrics?.price_btc !== null &&
      metrics?.price_btc !== undefined &&
      metrics?.alt_btc_20w_sma !== null &&
      metrics?.alt_btc_20w_sma !== undefined &&
      metrics?.alt_btc_90d_low !== null &&
      metrics?.alt_btc_90d_low !== undefined &&
      metrics.price_btc < metrics.alt_btc_20w_sma &&
      metrics.price_btc <= metrics.alt_btc_90d_low * 1.02;

    // Value-Trap filter for Satellites & High-Beta
    if (eligible && isValueTrapped) {
      if (asset.category === 'SATELLITE') {
        valueTrapStatus = 'DAMPED_HALF';
        effectiveScore *= 0.5;
      } else {
        valueTrapStatus = 'BLOCKED';
        effectiveScore = 0;
        eligible = false;
        blockedReasonSk = 'Value-Trap filter (pod 20W SMA pri 90D dne)';
      }
    }

    // Track exact hypothetical score of Krok 0 paused altcoins (if not also falling-knife or value-trap blocked)
    if (pausedByMacroGate && !isMstr) {
      const isFallingKnife =
        metrics?.change_7d_pct !== null &&
        metrics?.change_7d_pct !== undefined &&
        metrics.change_7d_pct <= -10;
      if (!isFallingKnife) {
        if (asset.category === 'HIGH_BETA' && isValueTrapped) {
          pausedByKrok0Map.set(asset.symbol, 0);
        } else if (asset.category === 'SATELLITE' && isValueTrapped) {
          pausedByKrok0Map.set(asset.symbol, rawScore * 0.5);
        } else {
          pausedByKrok0Map.set(asset.symbol, rawScore);
        }
      }
    }

    intermediate.push({
      asset,
      currentSharePct,
      eligible,
      blockedReasonSk,
      valueTrapStatus,
      macroDamperActive,
      discountScore: Number(discountScore.toFixed(1)),
      inverseVolScore: Number(inverseVolScore.toFixed(1)),
      trendScore: Number(trendScore.toFixed(1)),
      rawScore,
      effectiveScore: Number(effectiveScore.toFixed(2)),
      dynamicWeightPct: 0,
      mstrCarvePctOfBtc: 0,
      nasdaqWaiting: isProxy && !nasdaqOpen,
    });
  }

  // Normalize weights across eligible non-MSTRx assets (so sum = 100%)
  if (!sanityBlocked) {
    if (coreBtcFloorEnforced) {
      const btcRow = intermediate.find((r) => r.asset.symbol === 'BTC');
      if (btcRow) btcRow.dynamicWeightPct = 100;
    } else {
      const scoreSum = intermediate.reduce((acc, r) => acc + (r.asset.symbol === 'MSTRx' ? 0 : r.effectiveScore), 0);
      if (scoreSum > 0) {
        for (const row of intermediate) {
          if (row.asset.symbol !== 'MSTRx' && row.effectiveScore > 0) {
            row.dynamicWeightPct = (row.effectiveScore / scoreSum) * 100;
          }
        }
      } else {
        const btcRow = intermediate.find((r) => r.asset.symbol === 'BTC');
        if (btcRow && btcRow.eligible) btcRow.dynamicWeightPct = 100;
      }
    }
  }

  // Compute exact Krok 0 reflow share from paused Satellites + High-Beta BEFORE MSTRx carve
  // so redirected altcoin capital flows directly into CORE (BTC / WBTC) without leaking into MSTRx.
  const btcRow = intermediate.find((r) => r.asset.symbol === 'BTC');
  const mstrRow = intermediate.find((r) => r.asset.symbol === 'MSTRx');
  let krok0ReflowWeightPct = 0;
  if (!sanityBlocked && !coreBtcFloorEnforced && btcRow && pausedByKrok0Map.size > 0) {
    const activeNonMstrScoreSum = intermediate.reduce(
      (acc, r) => acc + (r.asset.symbol === 'MSTRx' ? 0 : r.effectiveScore),
      0,
    );
    let pausedScoreSum = 0;
    for (const s of pausedByKrok0Map.values()) pausedScoreSum += s;
    const ungatedScoreSum = activeNonMstrScoreSum + pausedScoreSum;
    if (pausedScoreSum > 0 && ungatedScoreSum > 0 && btcRow.effectiveScore > 0) {
      krok0ReflowWeightPct = Number(((pausedScoreSum / ungatedScoreSum) * 100).toFixed(2));
    }
  }

  // Phase 1 MSTRx: mNAV zones (< 1.0 exception under 200W SMA, 1.0–1.8 normal, 1.8–2.5 pause, > 2.5 rotate)
  let mstrCarveRuleSk = mstrx.reasonSk;

  if (mstrRow && btcRow && !sanityBlocked) {
    if (coreBtcFloorEnforced) {
      mstrRow.eligible = false;
      mstrCarveRuleSk = 'Podlaha Core BTC < 50 % — 0 % do MSTRx';
    } else if (!mstrx.allowedDca) {
      mstrRow.eligible = false;
      mstrRow.blockedReasonSk = mstrx.reasonSk;
    } else if (mstrRow.blockedReasonSk && !mstrRow.macroDamperActive) {
      mstrRow.eligible = false;
      mstrCarveRuleSk = mstrRow.blockedReasonSk;
    } else {
      // Smooth carve ratio over mNAV: max 15 % of the BTC part at ≤ 0.8× → 0 % at 1.8×
      // Phase 7: under the closed 200W gate only mNAV ≤ 0.85× qualifies — max 15 % of the BTC part (smooth)
      const carveRatio = krok0MacroGateClosed
        ? mstrx.bearBtcCarveRatio
        : interpolate([[0.8, 0.15], [1.8, 0]], mstrMnav != null && mstrMnav > 0 ? mstrMnav : 1.8);
      const organicBtcWeightPct = Math.max(0, btcRow.dynamicWeightPct - krok0ReflowWeightPct);
      // Under the closed gate MSTRx is the only exception: carve from the full Core weight, capped at 5–10 %
      const carveBase = krok0MacroGateClosed ? btcRow.dynamicWeightPct : organicBtcWeightPct;
      const carvedWeight = carveBase * carveRatio;
      mstrRow.eligible = carvedWeight > 0;
      mstrRow.blockedReasonSk = null;
      mstrRow.macroDamperActive = false;
      btcRow.dynamicWeightPct -= carvedWeight;
      mstrRow.dynamicWeightPct = carvedWeight;
      mstrRow.mstrCarvePctOfBtc = Number((carveRatio * 100).toFixed(1));
      mstrCarveRuleSk = `${mstrx.reasonSk} → ${carvedWeight.toFixed(1)} % týždenného DCA`;
    }
  }

  // Round cleanly to 2 decimals while preserving sum = 100
  const activeRows = intermediate.filter((r) => r.dynamicWeightPct > 0);
  if (activeRows.length > 0) {
    let roundedSum = 0;
    for (let i = 0; i < activeRows.length; i++) {
      if (i === activeRows.length - 1) {
        activeRows[i].dynamicWeightPct = Number(Math.max(0, 100 - roundedSum).toFixed(2));
      } else {
        activeRows[i].dynamicWeightPct = Number(activeRows[i].dynamicWeightPct.toFixed(2));
        roundedSum += activeRows[i].dynamicWeightPct;
      }
    }
  }

  const bySymbol: Record<string, ScoredAssetResult> = {};
  for (const row of intermediate) {
    bySymbol[row.asset.symbol] = row;
  }

  return {
    sanityBlocked,
    coreBtcFloorEnforced,
    krok0MacroGateClosed,
    krok0ReflowWeightPct,
    mstrMnav,
    mstrCarveRuleSk,
    mstrx,
    capsPct,
    nasdaqOpen,
    assets: intermediate,
    bySymbol,
  };
}
