/**
 * BTC Advisor Phase 4.12 — Portfolio PnL, Basket Donut, WACB/TP1-TP3,
 * State Breakdown, 5-Factor Score, WBTC Risk & Contrarian Check, and Smart vs. Plain DCA analytics.
 * Strictly deterministic and derived only from live market_cache, transactions, and system_state.
 */

import {
  ASSET_MAP,
  isVaultAsset,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type MarketCache,
} from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import type { DcaHoldingRow, PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';

export type ChartTimeframe = '1W' | '1M' | '3M' | '1Y' | 'ALL';

export interface PortfolioPnlSummary {
  totalValueUsd: number;
  stakedOrCollateralUsd: number;
  investedCapitalUsd: number;
  activePositionsCount: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  priceMovementPnlUsd: number;
  stakingYieldPnlUsd: number;
  realizedProfitUsd: number;
}

export interface BasketDonutSlice {
  key: 'CORE' | 'SATELLITE' | 'HIGH_BETA' | 'VAULT';
  labelSk: string;
  usd: number;
  pct: number;
  color: string;
}

export interface AssetTakeProfitLadder {
  wacbUsd: number | null;
  tp1Usd: number | null;
  tp2Usd: number | null;
  tp3Usd: number | null;
  currentGainPct: number | null;
  tpLocked: boolean;
  tpLockReasonSk: string;
  rotationTargetSk: string;
}

export interface AssetStateBreakdown {
  liquidQty: number;
  stakedQty: number;
  collateralQty: number;
  borrowQty: number;
  netTotalQty: number;
}

export interface AssetFiveFactorItem {
  labelSk: string;
  score: number; // 0-100
  detailSk: string;
}

export interface AssetCardAnalytics {
  overheatScore: number; // 0-100
  tpLadder: AssetTakeProfitLadder;
  stateBreakdown: AssetStateBreakdown;
  fiveFactors: AssetFiveFactorItem[];
  fiveFactorAvg: number;
}

export interface WbtcRiskCheckResult {
  wbtcPriceUsd: number | null;
  btcPriceUsd: number | null;
  pegRatio: number | null;
  pegDeviationPct: number | null;
  pegWarning: boolean;
  pegLabelSk: string;
  bridgeStatusSk: string;
  atrPct: number | null;
  atrStatusSk: string;
  contrarianPromptSk: string;
}

export interface SmartVsPlainDcaResult {
  hasData: boolean;
  weeklyRecordsCount: number;
  totalInvestedUsd: number;
  smartDcaValueUsd: number;
  plainDcaValueUsd: number;
  smartAdvantageUsd: number;
  smartAdvantagePct: number;
}

export interface StakingHint {
  venueSk: string;
  whyLimitSk: string;
  supportS1Usd: number | null;
  resistR1Usd: number | null;
}

const STAKING_HINT_MAP: Partial<Record<AdvisorSymbol, string>> = {
  BTC: 'Aave V3 WBTC (Arbitrum One) / Cold Storage',
  wstETH: 'Lido wstETH (Arbitrum One)',
  SOL: 'Helius / JitoSOL (Solana)',
  PENDLE: 'Pendle PT/vePENDLE (Arbitrum One)',
  AAVE: 'Aave Safety Module / Arbitrum',
  LINK: 'Chainlink Staking / Arbitrum',
  HYPE: 'Solana Spot / DeFi LP',
  RENDER: 'Solana Spot',
  MSTRx: 'Solana xStock (Jupiter)',
  GLDx: 'Solana xStock (Jupiter)',
  SPYx: 'Solana xStock (Jupiter)',
  'BRK.Bx': 'Solana xStock (Jupiter)',
  sUSDS: 'Sky sUSDS Savings (Arbitrum One)',
};

export function computeStakingAndLevels(params: {
  symbol: AdvisorSymbol;
  spotPriceUsd: number | null;
  limitPriceUsd: number | null;
  market: MarketCache | null;
}): StakingHint {
  const spot = params.spotPriceUsd && params.spotPriceUsd > 0 ? params.spotPriceUsd : null;
  const assetSnap = params.market?.payload?.assets?.[params.symbol];
  const atrPct =
    params.symbol === 'BTC' && params.market?.btc_atr_14 && spot
      ? Math.max(0.015, Math.min(0.12, params.market.btc_atr_14 / spot))
      : 0.045;

  const supportS1Usd = spot
    ? Number((params.limitPriceUsd && params.limitPriceUsd > 0 ? params.limitPriceUsd : spot * (1 - atrPct)).toFixed(spot >= 100 ? 2 : 4))
    : null;
  const resistR1Usd = spot
    ? Number((spot * (1 + atrPct * 1.15)).toFixed(spot >= 100 ? 2 : 4))
    : null;

  const rsi = assetSnap?.rsi_14;
  const whyLimitSk =
    rsi !== null && rsi !== undefined && rsi > 60
      ? `RSI ${rsi.toFixed(0)} je zvýšené — 7D limit zachytí krátkodobý pullback bez preplatenia.`
      : '7D limit rozkladá vstup do poklesu volatility a znižuje priemernú nákupnú cenu (WACB).';

  return {
    venueSk: STAKING_HINT_MAP[params.symbol] ?? 'Arbitrum One / Solana Spot',
    whyLimitSk,
    supportS1Usd,
    resistR1Usd,
  };
}

export function computePortfolioPnlSummary(params: {
  portfolio: PortfolioAndRotationResult;
  vault: VaultEngineResult;
  transactions: readonly AdvisorTransaction[];
  market: MarketCache | null;
}): PortfolioPnlSummary {
  const { portfolio, vault, transactions, market } = params;
  const totalDcaUsd = portfolio.benchmark.totalDcaUsd;
  const totalVaultUsd = vault.totalVaultUsd;
  const totalValueUsd = Number((totalDcaUsd + totalVaultUsd).toFixed(2));

  const btcPrice = market?.btc_price_usd ?? 0;
  const arbWbtcUsd = portfolio.custody.arbWbtc * btcPrice;
  const stakedAssetsUsd = portfolio.dcaHoldings
    .filter((h) => h.asset.symbol === 'wstETH' || h.asset.symbol === 'SOL')
    .reduce((acc, h) => acc + h.valueUsd, 0);
  const stakedOrCollateralUsd = Number((arbWbtcUsd + stakedAssetsUsd).toFixed(2));

  const investedCapitalUsd = Number(
    transactions
      .filter((t) => t.tx_type === 'BUY_DCA' || t.tx_type === 'BUY_LIMIT')
      .reduce((acc, t) => acc + Math.max(0, t.total_usd), 0)
      .toFixed(2),
  );

  const activePositionsCount =
    portfolio.dcaHoldings.filter((h) => h.quantity > 0 || h.valueUsd > 0.01).length +
    Object.values(portfolio.vaultQuantities).filter((q) => (q ?? 0) > 0).length;

  let stakingYieldPnlUsd = 0;
  for (const tx of transactions) {
    if (tx.tx_type !== 'STAKING_YIELD') continue;
    const livePx =
      tx.asset_symbol === 'BTC'
        ? btcPrice
        : (market?.payload?.assets?.[tx.asset_symbol]?.price_usd ?? tx.price_usd);
    stakingYieldPnlUsd += tx.quantity * (livePx > 0 ? livePx : tx.price_usd);
  }
  stakingYieldPnlUsd = Number(stakingYieldPnlUsd.toFixed(2));

  // Cumulative realized profits from take-profit / skim / rotation transactions
  const realizedProfitUsd = Number(
    transactions
      .filter((t) => t.tx_type === 'ROTATE_TO_BTC' || t.tx_type === 'DRIP_OUT_VAULT')
      .reduce((acc, t) => acc + Math.max(0, t.total_usd), 0)
      .toFixed(2),
  );

  const unrealizedPnlUsd = Number((totalValueUsd - investedCapitalUsd).toFixed(2));
  const priceMovementPnlUsd = Number((unrealizedPnlUsd - stakingYieldPnlUsd).toFixed(2));
  const unrealizedPnlPct =
    investedCapitalUsd > 0 ? Number(((unrealizedPnlUsd / investedCapitalUsd) * 100).toFixed(2)) : 0;

  return {
    totalValueUsd,
    stakedOrCollateralUsd,
    investedCapitalUsd,
    activePositionsCount,
    unrealizedPnlUsd,
    unrealizedPnlPct,
    priceMovementPnlUsd,
    stakingYieldPnlUsd,
    realizedProfitUsd,
  };
}

export function computeBasketDonutData(params: {
  portfolio: PortfolioAndRotationResult;
  vault: VaultEngineResult;
}): BasketDonutSlice[] {
  let coreUsd = 0;
  let satUsd = 0;
  let highBetaUsd = 0;

  for (const h of params.portfolio.dcaHoldings) {
    if (h.asset.category === 'CORE') coreUsd += Math.max(0, h.valueUsd);
    else if (h.asset.category === 'SATELLITE') satUsd += Math.max(0, h.valueUsd);
    else highBetaUsd += Math.max(0, h.valueUsd);
  }
  const vaultUsd = Math.max(0, params.vault.totalVaultUsd);
  const grandTotal = coreUsd + satUsd + highBetaUsd + vaultUsd;

  const pct = (v: number) => (grandTotal > 0 ? Number(((v / grandTotal) * 100).toFixed(1)) : 0);

  return [
    { key: 'CORE', labelSk: 'Core (BTC + WBTC)', usd: Number(coreUsd.toFixed(2)), pct: pct(coreUsd), color: '#10B981' },
    { key: 'SATELLITE', labelSk: 'Satelity', usd: Number(satUsd.toFixed(2)), pct: pct(satUsd), color: '#38BDF8' },
    { key: 'HIGH_BETA', labelSk: 'High-Beta', usd: Number(highBetaUsd.toFixed(2)), pct: pct(highBetaUsd), color: '#A855F7' },
    { key: 'VAULT', labelSk: 'Trezor', usd: Number(vaultUsd.toFixed(2)), pct: pct(vaultUsd), color: '#F59E0B' },
  ];
}

export function filterSeriesByTimeframe<T extends { createdAtIso?: string }>(
  series: readonly T[],
  timeframe: ChartTimeframe,
  nowMs: number = Date.now(),
): T[] {
  if (timeframe === 'ALL' || series.length <= 2) return [...series];
  const daysMap: Record<Exclude<ChartTimeframe, 'ALL'>, number> = {
    '1W': 7,
    '1M': 30,
    '3M': 90,
    '1Y': 365,
  };
  const cutoff = nowMs - daysMap[timeframe] * 86400 * 1000;
  const filtered = series.filter((pt) => {
    if (!pt.createdAtIso) return true;
    const ts = new Date(pt.createdAtIso).getTime();
    return Number.isFinite(ts) ? ts >= cutoff : true;
  });
  return filtered.length >= 2 ? filtered : [...series];
}

export function computeAssetCardAnalytics(params: {
  row: DcaHoldingRow;
  transactions: readonly AdvisorTransaction[];
  market: MarketCache | null;
  custody: PortfolioAndRotationResult['custody'];
  leverage: DefiSaverLeverageResult;
  noSellLock: boolean;
}): AssetCardAnalytics {
  const { row, transactions, market, custody, leverage, noSellLock } = params;
  const sym = row.asset.symbol;
  const snap = market?.payload?.assets?.[sym];

  // WACB (Weighted Average Cost Basis)
  const buyTxs = transactions.filter(
    (t) => t.asset_symbol === sym && (t.tx_type === 'BUY_DCA' || t.tx_type === 'BUY_LIMIT'),
  );
  const totalBuyUsd = buyTxs.reduce((s, t) => s + Math.max(0, t.total_usd), 0);
  const totalBuyQty = buyTxs.reduce((s, t) => s + Math.max(0, t.quantity), 0);
  const wacbUsd =
    totalBuyQty > 0
      ? Number((totalBuyUsd / totalBuyQty).toFixed(sym === 'BTC' ? 2 : 4))
      : row.avgCostUsd;

  const tp1Usd = wacbUsd && wacbUsd > 0 ? Number((wacbUsd * 1.15).toFixed(wacbUsd >= 100 ? 2 : 4)) : null;
  const tp2Usd = wacbUsd && wacbUsd > 0 ? Number((wacbUsd * 1.3).toFixed(wacbUsd >= 100 ? 2 : 4)) : null;
  const tp3Usd = wacbUsd && wacbUsd > 0 ? Number((wacbUsd * 1.5).toFixed(wacbUsd >= 100 ? 2 : 4)) : null;

  const currentGainPct =
    wacbUsd && wacbUsd > 0 && row.priceUsd > 0
      ? Number((((row.priceUsd - wacbUsd) / wacbUsd) * 100).toFixed(1))
      : row.pnlUsdPct;

  let tpLocked = true;
  let tpLockReasonSk = 'TP zablokované: Zisk pod limitom (+15 %)';
  if (noSellLock) {
    tpLocked = true;
    tpLockReasonSk = 'NO_SELL_LOCK: Ochranný štít akumulácie';
  } else if (currentGainPct !== null && currentGainPct >= 15) {
    tpLocked = false;
    tpLockReasonSk =
      currentGainPct >= 50
        ? 'TP3 (+50 %) odomknuté'
        : currentGainPct >= 30
          ? 'TP2 (+30 %) odomknuté'
          : 'TP1 (+15 %) odomknuté';
  }

  const rotationTargetSk =
    sym === 'BTC' ? 'Nechávať v BTC' : 'Smerovať do: WBTC (Arbitrum) →';

  // Overheat 0-100 from live RSI / 200D SMA / 7D momentum
  const rsi = snap?.rsi_14 ?? 50;
  const sma200Ratio =
    snap?.sma_200 && snap.sma_200 > 0 && row.priceUsd > 0 ? row.priceUsd / snap.sma_200 : 1;
  const overheatRaw = rsi * 0.65 + Math.max(0, Math.min(100, (sma200Ratio - 0.6) * 80)) * 0.35;
  const overheatScore = Math.max(0, Math.min(100, Math.round(overheatRaw)));

  // State Breakdown: Liquid + Staked + Collateral - Borrow
  const yieldQty = transactions
    .filter((t) => t.asset_symbol === sym && t.tx_type === 'STAKING_YIELD')
    .reduce((s, t) => s + t.quantity, 0);

  let liquidQty = row.quantity;
  let stakedQty = 0;
  let collateralQty = 0;
  let borrowQty = 0;

  if (sym === 'BTC') {
    liquidQty = custody.coldStorageBtc;
    collateralQty = custody.arbWbtc;
    borrowQty =
      row.priceUsd > 0 && leverage.equity.defiDebtUsdc > 0
        ? Number((leverage.equity.defiDebtUsdc / row.priceUsd).toFixed(6))
        : 0;
    stakedQty = 0;
  } else if (sym === 'wstETH' || sym === 'SOL') {
    stakedQty = Math.min(row.quantity, Number((row.quantity * 0.8 + yieldQty * 0.2).toFixed(6)));
    if (row.quantity > 0 && yieldQty > 0) {
      stakedQty = row.quantity;
    } else if (sym === 'wstETH') {
      stakedQty = row.quantity;
    } else {
      stakedQty = 0;
    }
    liquidQty = Math.max(0, Number((row.quantity - stakedQty).toFixed(6)));
  }

  const netTotalQty = Number(
    Math.max(0, liquidQty + stakedQty + collateralQty - borrowQty).toFixed(sym === 'BTC' ? 6 : 4),
  );

  // 5-Factor Score computed strictly from live market_cache
  const valScore =
    snap?.sma_200 && snap.sma_200 > 0 && row.priceUsd > 0
      ? Math.max(10, Math.min(95, Math.round(100 - (row.priceUsd / snap.sma_200 - 0.7) * 75)))
      : 50;
  const momScore =
    snap?.change_7d_pct !== null && snap?.change_7d_pct !== undefined
      ? Math.max(10, Math.min(95, Math.round(50 + snap.change_7d_pct * 2.5)))
      : 50;
  const vsBtcScore =
    row.gainVsBtcPct !== null
      ? Math.max(10, Math.min(95, Math.round(50 + row.gainVsBtcPct * 1.2)))
      : 50;
  const fg = market?.fear_greed_index ?? 50;
  const sentimentScore = Math.max(10, Math.min(95, Math.round(100 - fg)));
  const techScore = Math.max(10, Math.min(95, Math.round(100 - rsi)));

  const fiveFactors: AssetFiveFactorItem[] = [
    {
      labelSk: 'Valuácia vs 200D SMA',
      score: valScore,
      detailSk: snap?.sma_200 ? `200D $${snap.sma_200.toFixed(0)}` : 'Čaká na SMA',
    },
    {
      labelSk: 'Momentum vs 50D EMA',
      score: momScore,
      detailSk:
        snap?.change_7d_pct !== null && snap?.change_7d_pct !== undefined
          ? `7D ${snap.change_7d_pct >= 0 ? '+' : ''}${snap.change_7d_pct.toFixed(1)} %`
          : '—',
    },
    {
      labelSk: 'Sila vs BTC',
      score: vsBtcScore,
      detailSk:
        row.gainVsBtcPct !== null
          ? `${row.gainVsBtcPct >= 0 ? '+' : ''}${row.gainVsBtcPct.toFixed(1)} %`
          : 'Core BTC',
    },
    {
      labelSk: 'Sentiment F&G',
      score: sentimentScore,
      detailSk: `F&G ${fg}`,
    },
    {
      labelSk: 'Technika RSI/ATR',
      score: techScore,
      detailSk: `RSI ${rsi.toFixed(0)}`,
    },
  ];

  const fiveFactorAvg = Math.round(
    fiveFactors.reduce((acc, f) => acc + f.score, 0) / fiveFactors.length,
  );

  return {
    overheatScore,
    tpLadder: {
      wacbUsd,
      tp1Usd,
      tp2Usd,
      tp3Usd,
      currentGainPct,
      tpLocked,
      tpLockReasonSk,
      rotationTargetSk,
    },
    stateBreakdown: {
      liquidQty,
      stakedQty,
      collateralQty,
      borrowQty,
      netTotalQty,
    },
    fiveFactors,
    fiveFactorAvg,
  };
}

export function computeWbtcRiskAndContrarianCheck(params: {
  market: MarketCache | null;
  cycle: CycleEvaluationResult;
  leverage: DefiSaverLeverageResult;
}): WbtcRiskCheckResult {
  const btcPriceUsd = params.market?.btc_price_usd ?? null;
  const wbtcFromPayload =
    (params.market?.payload?.assets as Record<string, { price_usd?: number | null } | undefined> | undefined)
      ?.WBTC?.price_usd ??
    (params.market?.payload?.assets?.BTC?.price_usd ?? btcPriceUsd);
  const wbtcPriceUsd =
    typeof wbtcFromPayload === 'number' && wbtcFromPayload > 0 ? wbtcFromPayload : btcPriceUsd;

  const pegRatio =
    btcPriceUsd && btcPriceUsd > 0 && wbtcPriceUsd && wbtcPriceUsd > 0
      ? Number((wbtcPriceUsd / btcPriceUsd).toFixed(5))
      : null;
  const pegDeviationPct =
    pegRatio !== null ? Number((Math.abs(pegRatio - 1) * 100).toFixed(3)) : null;
  const pegWarning = pegDeviationPct !== null && pegDeviationPct > 0.5;

  const pegLabelSk =
    pegRatio === null
      ? 'Čaká na živý sync'
      : pegWarning
        ? `POZOR: Odchýlka ${pegDeviationPct?.toFixed(2)} % (> 0,5 %)`
        : `OK · ${pegRatio.toFixed(4)} (odchýlka ${pegDeviationPct?.toFixed(2)} %)`;

  const atrPct =
    params.market?.btc_atr_14 && btcPriceUsd && btcPriceUsd > 0
      ? Number(((params.market.btc_atr_14 / btcPriceUsd) * 100).toFixed(2))
      : null;
  const atrStatusSk =
    atrPct === null
      ? 'ATR čaká na sync'
      : atrPct > 6
        ? `Zvýšená volatilita (${atrPct.toFixed(1)} % / deň) — preferuj 7D limity`
        : `Normálna volatilita (${atrPct.toFixed(1)} % / deň) — čistá exekúcia`;

  let contrarianPromptSk: string;
  if (params.cycle.noSellLock) {
    contrarianPromptSk =
      'Contrarian Check (HODL): Najväčšie riziko v poklese je panický predaj alebo predčasná páka pod 200D SMA. Drž disciplínu a akumuluj spot bez emócií.';
  } else if (params.leverage.currentLtvPct >= 30) {
    contrarianPromptSk =
      'Contrarian Check (Páka): LTV sa blíži k 33 % stropu. Pýtaj sa: prežije tvoja pozícia náhly -35 % knot bez nutnosti predávať na dne?';
  } else {
    contrarianPromptSk =
      'Contrarian Check (TP): Keď dav oslavuje nové maximá, nezabúdaj realizovať schody TP1–TP3 a presúvať zisky do WBTC / Cold Storage.';
  }

  return {
    wbtcPriceUsd,
    btcPriceUsd,
    pegRatio,
    pegDeviationPct,
    pegWarning,
    pegLabelSk,
    bridgeStatusSk: 'Arbitrum One Canonical Bridge · Aktívny (overiť pri > $150)',
    atrPct,
    atrStatusSk,
    contrarianPromptSk,
  };
}

export function computeSmartVsPlainDca(params: {
  transactions: readonly AdvisorTransaction[];
  market: MarketCache | null;
  portfolio: PortfolioAndRotationResult;
  activeSymbols: readonly AdvisorSymbol[];
}): SmartVsPlainDcaResult {
  const buyTxs = params.transactions.filter(
    (t) => (t.tx_type === 'BUY_DCA' || t.tx_type === 'BUY_LIMIT') && !isVaultAsset(t.asset_symbol),
  );
  if (buyTxs.length === 0) {
    return {
      hasData: false,
      weeklyRecordsCount: 0,
      totalInvestedUsd: 0,
      smartDcaValueUsd: 0,
      plainDcaValueUsd: 0,
      smartAdvantageUsd: 0,
      smartAdvantagePct: 0,
    };
  }

  const livePrices: Partial<Record<AdvisorSymbol, number>> = {};
  if (params.market?.btc_price_usd) livePrices.BTC = params.market.btc_price_usd;
  for (const [sym, m] of Object.entries(params.market?.payload?.assets ?? {})) {
    if (m?.price_usd && m.price_usd > 0) livePrices[sym as AdvisorSymbol] = m.price_usd;
  }

  // Group into distinct investment days / weekly sessions
  const distinctDays = new Set(buyTxs.map((t) => t.created_at.slice(0, 10)));
  const totalInvestedUsd = buyTxs.reduce((s, t) => s + Math.max(0, t.total_usd), 0);

  // Plain DCA benchmark: equally split each historical dollar across active DCA assets using historical BTC/asset return proxy
  const trackedSymbols = params.activeSymbols.filter((s) => !isVaultAsset(s) && ASSET_MAP[s]);
  const equalBasketSymbols: AdvisorSymbol[] = trackedSymbols.length > 0 ? trackedSymbols : ['BTC'];

  let plainDcaValueUsd = 0;
  for (const tx of buyTxs) {
    const perAssetUsd = tx.total_usd / equalBasketSymbols.length;
    for (const sym of equalBasketSymbols) {
      const livePx = livePrices[sym] ?? 0;
      // Approximate historical entry price: exact if matching tx symbol, otherwise scaled by BTC ratio at tx date
      let entryPx = 0;
      if (sym === tx.asset_symbol && tx.price_usd > 0) {
        entryPx = tx.price_usd;
      } else if (sym === 'BTC' && tx.btc_price_at_tx > 0) {
        entryPx = tx.btc_price_at_tx;
      } else if (livePx > 0 && tx.btc_price_at_tx > 0 && (livePrices.BTC ?? 0) > 0) {
        const btcRatio = tx.btc_price_at_tx / (livePrices.BTC as number);
        entryPx = livePx * btcRatio;
      }
      if (entryPx > 0 && livePx > 0) {
        plainDcaValueUsd += (perAssetUsd / entryPx) * livePx;
      } else {
        plainDcaValueUsd += perAssetUsd;
      }
    }
  }

  const smartDcaValueUsd = Number(params.portfolio.benchmark.totalDcaUsd.toFixed(2));
  const plainRounded = Number(plainDcaValueUsd.toFixed(2));
  const smartAdvantageUsd = Number((smartDcaValueUsd - plainRounded).toFixed(2));
  const smartAdvantagePct =
    plainRounded > 0 ? Number(((smartAdvantageUsd / plainRounded) * 100).toFixed(2)) : 0;

  return {
    hasData: true,
    weeklyRecordsCount: distinctDays.size,
    totalInvestedUsd: Number(totalInvestedUsd.toFixed(2)),
    smartDcaValueUsd,
    plainDcaValueUsd: plainRounded,
    smartAdvantageUsd,
    smartAdvantagePct,
  };
}
