/**
 * BTC Advisor — Core Portfolio PnL, Basket Donut, Timeframe Filtering,
 * Smart vs. Plain DCA Benchmark, and Staking/Limit Helpers.
 * Strictly deterministic and derived only from live market_cache, transactions, and system_state.
 */

import {
  ASSET_MAP,
  isVaultAsset,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type MarketCache,
} from '@/lib/advisorAssets';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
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
  const atr14 = assetSnap?.atr_14d_usd ?? null;
  const atrPct = atr14 && spot ? Math.max(0.015, Math.min(0.12, atr14 / spot)) : 0.045;

  const supportS1Usd = spot
    ? Number(
        (params.limitPriceUsd && params.limitPriceUsd > 0 ? params.limitPriceUsd : spot * (1 - atrPct)).toFixed(
          spot >= 100 ? 2 : 4,
        ),
      )
    : null;
  const resistR1Usd = spot
    ? Number((spot * (1 + atrPct * 1.15)).toFixed(spot >= 100 ? 2 : 4))
    : null;

  const rsi = params.symbol === 'BTC' ? params.market?.btc_weekly_rsi : null;
  const whyLimitSk =
    rsi !== null && rsi !== undefined && rsi > 60
      ? `RSI ${rsi.toFixed(0)} je zvýšené — 7D limit zachytí krátkodobý pullback bez preplatenia.`
      : '7D limit rozkladá vstup do poklesu volatility a znižuje priemernú nákupnú cenu.';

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
  discoveredWalletTotalUsd?: number;
  discoveredWalletCostUsd?: number;
  discoveredCount?: number;
}): PortfolioPnlSummary {
  const { portfolio, vault, transactions, market } = params;
  const extraValue = Math.max(0, params.discoveredWalletTotalUsd ?? 0);
  const extraCost = Math.max(0, params.discoveredWalletCostUsd ?? 0);
  const extraCount = Math.max(0, params.discoveredCount ?? 0);

  const totalDcaUsd = portfolio.benchmark.totalDcaUsd;
  const totalVaultUsd = vault.totalVaultUsd;
  const totalValueUsd = Number((totalDcaUsd + totalVaultUsd + extraValue).toFixed(2));

  const btcPrice = market?.btc_price_usd ?? 0;
  const arbWbtcUsd = portfolio.custody.arbWbtc * btcPrice;
  const stakedAssetsUsd = portfolio.dcaHoldings
    .filter((h) => h.asset.symbol === 'wstETH' || h.asset.symbol === 'SOL')
    .reduce((acc, h) => acc + h.valueUsd, 0);
  const stakedOrCollateralUsd = Number((arbWbtcUsd + stakedAssetsUsd).toFixed(2));

  const investedFromTx = transactions
    .filter((t) => t.tx_type === 'BUY_DCA' || t.tx_type === 'BUY_LIMIT')
    .reduce((acc, t) => acc + Math.max(0, t.total_usd), 0);
  const investedCapitalUsd = Number((investedFromTx + extraCost).toFixed(2));

  const activePositionsCount =
    portfolio.dcaHoldings.filter((h) => h.quantity > 0 || h.valueUsd > 0.01).length +
    Object.values(portfolio.vaultQuantities).filter((q) => (q ?? 0) > 0).length +
    extraCount;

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

  const distinctDays = new Set(buyTxs.map((t) => t.created_at.slice(0, 10)));
  const totalInvestedUsd = buyTxs.reduce((s, t) => s + Math.max(0, t.total_usd), 0);

  const trackedSymbols = params.activeSymbols.filter((s) => !isVaultAsset(s) && ASSET_MAP[s]);
  const equalBasketSymbols: AdvisorSymbol[] = trackedSymbols.length > 0 ? trackedSymbols : ['BTC'];

  let plainDcaValueUsd = 0;
  for (const tx of buyTxs) {
    const perAssetUsd = tx.total_usd / equalBasketSymbols.length;
    for (const sym of equalBasketSymbols) {
      const livePx = livePrices[sym] ?? 0;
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
