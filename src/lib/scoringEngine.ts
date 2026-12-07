import {
  resolveActiveDcaAssets,
  type AdvisorAssetDef,
  type AdvisorSymbol,
  type MarketCache,
} from '@/lib/advisorAssets';
import { clamp, type CycleEvaluationResult } from '@/lib/cycleEngine';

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
): ScoringEngineResult {
  const nasdaqOpen = market?.nasdaq_open ?? false;
  const mstrMnav = market?.mstr_mnav ?? null;
  const assetsMap = market?.payload?.assets;

  const btcMetrics = assetsMap?.BTC;
  const sanityBlocked = !market || !btcMetrics || !btcMetrics.sanity_ok || !btcMetrics.price_usd;

  // Core BTC floor (50% / 52% hysteresis) uses Net Equity share from rotationEngine
  const coreBtcFloorEnforced = hasAnyDcaHoldings && cycle.btcFloorActive;

  // Krok 0 (BTC Macro Gate): closed whenever BTC < 200W SMA (or cycle hysteresis flags !above200wSma)
  const krok0MacroGateClosed =
    !cycle.above200wSma ||
    Boolean(
      market?.btc_price_usd &&
        market?.btc_200w_sma &&
        market.btc_price_usd < market.btc_200w_sma,
    );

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

    if (sanityBlocked || !metrics || !metrics.sanity_ok || !metrics.price_usd || metrics.price_usd <= 0) {
      eligible = false;
      blockedReasonSk = 'OVERIŤ DÁTA — nevalidná cena z API';
    } else if (coreBtcFloorEnforced && !isBtc) {
      eligible = false;
      blockedReasonSk = 'Podlaha Core BTC < 50 % (cieľ ≥ 52 %)';
    } else if (asset.portfolioCapPct !== null && currentSharePct >= asset.portfolioCapPct) {
      eligible = false;
      blockedReasonSk = `Dosiahnutý strop portfólia (${asset.portfolioCapPct} %)`;
    } else if ((asset.category === 'SATELLITE' || asset.category === 'HIGH_BETA') && krok0MacroGateClosed) {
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

  // Contrarian MSTRx carving from Core BTC organic (pre-reflow) dynamic weight
  let mstrCarveRuleSk = 'mNAV nedostupné — 0 % z Core BTC';

  if (mstrRow && btcRow && !sanityBlocked) {
    if (coreBtcFloorEnforced) {
      mstrCarveRuleSk = 'Podlaha Core BTC < 50 % — 0 % do MSTRx';
    } else if (!mstrRow.eligible) {
      mstrCarveRuleSk = mstrRow.blockedReasonSk ?? 'MSTRx blokované';
    } else if (mstrMnav === null || !Number.isFinite(mstrMnav)) {
      mstrRow.eligible = false;
      mstrRow.blockedReasonSk = 'Chýba výpočet MSTR mNAV';
      mstrCarveRuleSk = 'Chýba MSTR mNAV — 0 % z Core BTC';
    } else if (mstrMnav > 0.95) {
      mstrRow.eligible = false;
      mstrRow.blockedReasonSk = `mNAV ${mstrMnav.toFixed(2)}× > 0.95× (bez zľavy)`;
      mstrCarveRuleSk = `mNAV ${mstrMnav.toFixed(2)}× > 0.95× → 0 % z Core BTC`;
    } else {
      const carveRatio = mstrMnav < 0.85 ? 0.5 : 0.25;
      // Carve only from Core BTC's organic weight; Krok 0 altcoin reflow stays 100% in CORE (BTC / WBTC)
      const organicBtcWeightPct = Math.max(0, btcRow.dynamicWeightPct - krok0ReflowWeightPct);
      const carvedWeight = organicBtcWeightPct * carveRatio;
      btcRow.dynamicWeightPct -= carvedWeight;
      mstrRow.dynamicWeightPct = carvedWeight;
      mstrRow.mstrCarvePctOfBtc = carveRatio * 100;
      mstrCarveRuleSk =
        carveRatio === 0.5
          ? `mNAV ${mstrMnav.toFixed(2)}× < 0.85× → 50 % organickej váhy Core BTC do MSTRx`
          : `mNAV ${mstrMnav.toFixed(2)}× (0.85–0.95×) → 25 % organickej váhy Core BTC do MSTRx`;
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
    nasdaqOpen,
    assets: intermediate,
    bySymbol,
  };
}
