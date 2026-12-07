import { describe, expect, it } from 'vitest';
import { aaveAccountMetrics, decodeHealthFactor, decodeReserveTokens, multiCollateralView, pickAaveReadAddress } from './aaveAccount';
import {
  FX_BADGE_SK,
  OPTIMAL_SK,
  buildShifterMarkets,
  planLoanShift,
  shiftCostUsd,
  type ShifterMarket,
} from './loanShifter';
import { altseasonIndex, altseasonTone, isEligibleAlt, parseBtcDominance, pickWithLastKnown } from './altseason';
import { ALLOWED_DCA_NETWORKS, chooseNetwork, isDcaNetworkAllowed, l1BatchTransferAllowed } from '@/engines/curatorEngine';
import { reconcileWatchlist, valueCandidate, type DiscoveryCandidate, type Evaluated, type WatchItem } from '@/engines/discoveryEngine';
import { usableSecFundamentals } from '@/engines/discoverySources';
import { evaluateMstrx, mstrxBearBtcCarveRatio } from '@/lib/phase1/macroGate';

const word = (hex: string) => hex.replace(/^0x/, '').padStart(64, '0');
const addrWord = (a: string) => word(a.toLowerCase());

describe('Phase 7 — Aave V3 shared account (1:1 DeFi Saver)', () => {
  it('formulas: LTV, Ratio, Páka, HF, distance to liquidation', () => {
    const m = aaveAccountMetrics({ totalCollateralBaseUsd: 20000, totalDebtBaseUsd: 5000, liquidationThresholdPct: 78, healthFactor: 3.12 });
    expect(m.ltvPct).toBe(25);
    expect(m.ratioPct).toBe(400);
    expect(m.leverage).toBeCloseTo(20000 / 15000, 12);
    expect(m.healthFactor).toBe(3.12);
    expect(m.distanceToLiquidationPct).toBeCloseTo((1 - 1 / 3.12) * 100, 12);
    const empty = aaveAccountMetrics({ totalCollateralBaseUsd: 1000, totalDebtBaseUsd: 0, liquidationThresholdPct: 78, healthFactor: null });
    expect(empty.ratioPct).toBeNull();
    expect(empty.distanceToLiquidationPct).toBeNull();
    expect(empty.leverage).toBe(1);
  });
  it('HF = healthFactor / 1e18; uint256 max (no debt) → null', () => {
    expect(decodeHealthFactor(2_500_000_000_000_000_000n)).toBe(2.5);
    expect(decodeHealthFactor(2n ** 256n - 1n)).toBeNull();
  });
  it('aToken / variable debt token resolved from getReserveData (word 8 / word 10)', () => {
    const words = Array.from({ length: 15 }, () => word('0'));
    words[8] = addrWord('078f358208685046a11c85e8ad32895ded33a249');
    words[10] = addrWord('92b42c66840c7ad907b4bf74879ff3ef7c529473');
    const r = decodeReserveTokens('0x' + words.join(''));
    expect(r).toEqual({ aToken: '0x078f358208685046a11c85e8ad32895ded33a249', variableDebtToken: '0x92b42c66840c7ad907b4bf74879ff3ef7c529473' });
    expect(decodeReserveTokens('0x' + word('0').repeat(15))).toBeNull();
    expect(decodeReserveTokens('0x1234')).toBeNull();
  });
  it('2+ collaterals → Likvidácia: N/A (multi-kolaterál) + account drop + supply breakdown', () => {
    const v = multiCollateralView([{ symbol: 'WBTC', qty: 0.1, priceUsd: 100000 }, { symbol: 'wstETH', qty: 2, priceUsd: 4000 }], 2);
    expect(v.multi).toBe(true);
    expect(v.liqLabelSk).toBe('Likvidácia: N/A (multi-kolaterál)');
    expect(v.accountDropPct).toBe(-50);
    expect(v.legs.map((l) => [l.symbol, l.qty, l.usd])).toEqual([['WBTC', 0.1, 10000], ['wstETH', 2, 8000]]);
    const single = multiCollateralView([{ symbol: 'WBTC', qty: 0.1, priceUsd: 100000 }, { symbol: 'wstETH', qty: 0, priceUsd: 4000 }], 2);
    expect(single.multi).toBe(false);
    expect(single.liqPriceUsd).toBe(50000);
  });
  it('wstETH-only supply is a position (never "Žiadna pozícia")', () => {
    const v = multiCollateralView([{ symbol: 'WBTC', qty: 0, priceUsd: 100000 }, { symbol: 'wstETH', qty: 1.5, priceUsd: 4000 }], null);
    expect(v.legs).toHaveLength(1);
    expect(v.legs[0].symbol).toBe('wstETH');
  });
  it('Smart Wallet (Settings) wins, else the main Arbitrum address', () => {
    const sw = '0x' + 'a'.repeat(40), main = '0x' + 'b'.repeat(40);
    expect(pickAaveReadAddress(sw, main)).toEqual({ address: sw, source: 'SMART_WALLET' });
    expect(pickAaveReadAddress('', main)).toEqual({ address: main, source: 'MAIN_ARBITRUM' });
    expect(pickAaveReadAddress(null, 'nope')).toBeNull();
  });
});

const mk = (p: Partial<ShifterMarket> & Pick<ShifterMarket, 'protocol' | 'chain' | 'collateral' | 'debt'>): ShifterMarket => ({
  id: `${p.protocol}|${p.chain}|${p.collateral}|${p.debt}`,
  borrowApyPct: 5,
  maxLtvPct: 78,
  tvlUsd: 100e6,
  utilizationPct: 70,
  ...p,
});
const CUR = mk({ protocol: 'Aave V3', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', borrowApyPct: 6 });
const POS = { protocol: 'Aave V3', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', collateralUsd: 40000, debtUsd: 10000 } as const;

describe('Phase 7 — Loan Shifter (DefiLlama free endpoints)', () => {
  it('joins /pools + /lendBorrow: isolated (Morpho/Fluid) and pooled (Aave/Compound) markets, allowed chains only', () => {
    const pools = [
      { pool: 'm1', chain: 'Base', project: 'morpho-blue', symbol: 'CBBTC' },
      { pool: 'a1', chain: 'Arbitrum', project: 'aave-v3', symbol: 'WBTC' },
      { pool: 'a2', chain: 'Arbitrum', project: 'aave-v3', symbol: 'USDC' },
      { pool: 'c1', chain: 'Arbitrum', project: 'compound-v3', symbol: 'WBTC', poolMeta: 'USDT-pool' },
      { pool: 'c2', chain: 'Arbitrum', project: 'compound-v3', symbol: 'USDT' },
      { pool: 'c3', chain: 'Arbitrum', project: 'compound-v3', symbol: 'USDC' },
      { pool: 'e1', chain: 'Ethereum', project: 'aave-v3', symbol: 'WBTC' },
    ];
    const lb = [
      { pool: 'm1', apyBaseBorrow: 4.7, apyRewardBorrow: 0.2, totalSupplyUsd: 100e6, totalBorrowUsd: 50e6, ltv: 0.86, borrowable: true, mintedCoin: 'USDC' },
      { pool: 'a1', apyBaseBorrow: 0.6, totalSupplyUsd: 170e6, totalBorrowUsd: 5e6, ltv: 0.78, borrowable: true },
      { pool: 'a2', apyBaseBorrow: 4.3, totalSupplyUsd: 142e6, totalBorrowUsd: 125e6, ltv: 0, borrowable: true },
      { pool: 'c1', apyBaseBorrow: null, totalSupplyUsd: 7e6, ltv: 0.7, borrowable: true },
      { pool: 'c2', apyBaseBorrow: 3.4, totalSupplyUsd: 9.9e6, totalBorrowUsd: 7e6, ltv: 0, borrowable: true },
      { pool: 'c3', apyBaseBorrow: 2.9, totalSupplyUsd: 14e6, totalBorrowUsd: 7e6, ltv: 0, borrowable: true },
      { pool: 'e1', apyBaseBorrow: 1, totalSupplyUsd: 1e9, ltv: 0.8, borrowable: true },
    ];
    const m = buildShifterMarkets(pools, lb);
    const ids = m.map((x) => x.id).sort();
    expect(ids).toEqual(['Aave V3|Arbitrum|WBTC|USDC', 'Compound V3|Arbitrum|WBTC|USDT', 'Morpho Blue|Base|cbBTC|USDC']);
    const morpho = m.find((x) => x.protocol === 'Morpho Blue')!;
    expect(morpho.borrowApyPct).toBeCloseTo(4.5, 9);
    expect(morpho.utilizationPct).toBe(50);
    const aave = m.find((x) => x.protocol === 'Aave V3')!;
    expect(aave.utilizationPct).toBeCloseTo((125 / 142) * 100, 9);
    expect(aave.maxLtvPct).toBe(78);
  });
  it('USD rules: TVL ≥ $10M, util ≤ 85 %, diff ≥ 1.5 %; worse LT excluded', () => {
    const good = mk({ protocol: 'Morpho Blue', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', borrowApyPct: 3, maxLtvPct: 86 });
    const worseLt = mk({ protocol: 'Compound V3', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', borrowApyPct: 1, maxLtvPct: 75 });
    const smallTvl = mk({ protocol: 'Fluid', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDT', borrowApyPct: 1, maxLtvPct: 85, tvlUsd: 9e6 });
    const hot = mk({ protocol: 'Fluid', chain: 'Base', collateral: 'cbBTC', debt: 'USDC', borrowApyPct: 1, maxLtvPct: 85, utilizationPct: 90 });
    const p = planLoanShift([CUR, good, worseLt, smallTvl, hot], POS);
    expect(p.status).toBe('SHIFT');
    expect(p.best?.market.id).toBe(good.id);
    expect(p.best?.savingsUsdYr).toBeCloseTo(300, 9);
    expect(p.alternatives).toHaveLength(0);
    const small = mk({ protocol: 'Morpho Blue', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', borrowApyPct: 4.8, maxLtvPct: 86 });
    expect(planLoanShift([CUR, small], POS).status).toBe('OPTIMAL'); // diff 1.2 % < 1.5 %
  });
  it('break-even guard: payback ≤ 60 days AND ≥ $50/yr, else quiet optimal state', () => {
    const c = mk({ protocol: 'Morpho Blue', chain: 'Arbitrum', collateral: 'WBTC', debt: 'USDC', borrowApyPct: 4, maxLtvPct: 86 });
    const tiny = { ...POS, debtUsd: 2000 }; // 2 % × $2k = $40/yr < $50
    const p = planLoanShift([CUR, c], tiny);
    expect(p.status).toBe('OPTIMAL');
    expect(p.headlineSk).toBe(OPTIMAL_SK);
    // cross-chain + collateral swap: cost includes 4 tx gas, 0.10 % flash/swap on debt + collateral, bridge 0.05 %
    const far = mk({ protocol: 'Morpho Blue', chain: 'Base', collateral: 'cbBTC', debt: 'USDC', borrowApyPct: 4, maxLtvPct: 86 });
    expect(shiftCostUsd(POS, far)).toBeCloseTo(4 * 0.5 + 0.001 * 50000 + 0.0005 * 40000, 9);
    const big = planLoanShift([CUR, far], { ...POS, debtUsd: 1000, collateralUsd: 400000 }); // $20/yr vs ~$600 cost
    expect(big.status).toBe('OPTIMAL');
  });
  it('EUR stables: only if ≥ 4 % cheaper than USD, TVL ≥ $2M, util ≤ 75 %, +3.5 % FX premium, FX badge', () => {
    const eur = mk({ protocol: 'Morpho Blue', chain: 'Arbitrum', collateral: 'WBTC', debt: 'EURe', borrowApyPct: 1.5, maxLtvPct: 86, tvlUsd: 3e6, utilizationPct: 60 });
    const p = planLoanShift([CUR, eur], { ...POS, debtUsd: 30000 });
    expect(p.status).toBe('SHIFT');
    expect(p.best?.fxRisk).toBe(true);
    expect(p.best?.effectiveApyPct).toBe(5);
    expect(FX_BADGE_SK).toBe('FX riziko (EUR/USD)');
    const notCheapEnough = { ...eur, borrowApyPct: 2.5 };
    expect(planLoanShift([CUR, notCheapEnough], { ...POS, debtUsd: 30000 }).best).toBeNull();
    const busy = { ...eur, utilizationPct: 80 };
    expect(planLoanShift([CUR, busy], { ...POS, debtUsd: 30000 }).best).toBeNull();
  });
  it('empty position: best safe protocol to open (cost $0)', () => {
    const base = mk({ protocol: 'Aave V3', chain: 'Base', collateral: 'cbBTC', debt: 'USDC', borrowApyPct: 4.4, maxLtvPct: 81 });
    const hotCur = { ...CUR, borrowApyPct: 4.3, utilizationPct: 88 };
    const p = planLoanShift([hotCur, base], { ...POS, collateralUsd: 0, debtUsd: 0 });
    expect(p.status).toBe('OPEN');
    expect(p.best?.market.id).toBe(base.id);
    expect(p.best?.costUsd).toBe(0);
  });
  it('no data → honest waiting state', () => {
    expect(planLoanShift([], POS).status).toBe('NO_DATA');
  });
});

describe('Phase 7 — Altcoin Season Index & BTC.D', () => {
  it('index = % of Top-50 alts beating BTC over 90D; needs ≥ 30 samples', () => {
    const perf = Array.from({ length: 50 }, (_, i) => ({ symbol: `A${i}`, vsBtc90dPct: i < 28 ? 5 : -5 }));
    expect(altseasonIndex(perf)).toBe(56);
    expect(altseasonIndex(perf.slice(0, 20))).toBeNull();
  });
  it('tones: < 25 Bitcoin Season, 25–75 neutral, > 75 Altcoin Season', () => {
    expect(altseasonTone(24)).toBe('BITCOIN_SEASON');
    expect(altseasonTone(25)).toBe('NEUTRAL');
    expect(altseasonTone(75)).toBe('NEUTRAL');
    expect(altseasonTone(76)).toBe('ALTCOIN_SEASON');
  });
  it('excludes stablecoins and wrapped / staked tokens', () => {
    const st = new Set(['tether']);
    expect(isEligibleAlt({ id: 'tether', symbol: 'usdt', name: 'Tether' }, st)).toBe(false);
    expect(isEligibleAlt({ id: 'wrapped-bitcoin', symbol: 'wbtc', name: 'Wrapped Bitcoin' }, st)).toBe(false);
    expect(isEligibleAlt({ id: 'staked-ether', symbol: 'steth', name: 'Lido Staked Ether' }, st)).toBe(false);
    expect(isEligibleAlt({ id: 'solana', symbol: 'sol', name: 'Solana' }, st)).toBe(true);
  });
  it('BTC.D parsed from CoinGecko /global; outage → last known or —, never 0', () => {
    expect(parseBtcDominance({ data: { market_cap_percentage: { btc: 58.43 } } })).toBe(58.4);
    expect(parseBtcDominance({ data: { market_cap_percentage: { btc: 0 } } })).toBeNull();
    expect(pickWithLastKnown(null, { value: 57.9, at: 1 }, { allowZero: false })).toEqual({ value: 57.9, isLastKnown: true });
    expect(pickWithLastKnown(0, null, { allowZero: false })).toEqual({ value: null, isLastKnown: false });
  });
});

const cand = (o: Partial<DiscoveryCandidate>): DiscoveryCandidate => ({
  id: 'x', symbol: 'X', name: 'X', assetClass: 'CRYPTO', network: 'ARBITRUM', address: '0x1', priceUsd: 1, marketCapUsd: 5e9, fdvUsd: 5e9,
  liquidityUsd: 5e6, volume24hUsd: null, ownerEarningsUsd: 5e8, earningsGrowthPct: 5, trendValueUsd: null, athChangePct: -50, change30dPct: 2, change1yPct: 5, source: 't', ...o,
});

describe('Phase 7 — Ethereum L1 banned for DCA (allowed low-cost networks)', () => {
  it('allow-list = every low-cost chain incl. HyperEVM; only Ethereum L1 is banned (Phase 8 / t25u)', () => {
    expect([...ALLOWED_DCA_NETWORKS].sort()).toEqual(['ARBITRUM', 'AVALANCHE', 'BASE', 'BNB', 'HYPERLIQUID', 'OPTIMISM', 'POLYGON', 'ROBINHOOD', 'SOLANA']);
    expect(isDcaNetworkAllowed('ETHEREUM')).toBe(false);
    expect(isDcaNetworkAllowed('HYPERLIQUID')).toBe(true);
  });
  it('chooseNetwork never picks Ethereum L1; SKY (L1 only) → no DCA network', () => {
    const sky = chooseNetwork([{ network: 'ETHEREUM', liquidityUsd: 1e8 }], new Set());
    expect(sky.network).toBeNull();
    expect(sky.reasonSk).toMatch(/Ethereum L1/);
    const paired = chooseNetwork([{ network: 'ETHEREUM', liquidityUsd: 1e9 }, { network: 'BASE', liquidityUsd: 1e5 }], new Set());
    expect(paired.network).toBe('BASE');
  });
  it('watchlist: L1 items removed visibly, L1 candidates never added', () => {
    const v = valueCandidate(cand({}));
    const ev: Evaluated[] = [
      { c: cand({ id: 'ETHEREUM:sky', symbol: 'SKY', network: 'ETHEREUM' }), v, sec: { status: 'PASS', flags: [], source: 'GoPlus', liquidityUsd: 5e6 } },
    ];
    const prevItem = { id: 'ETHEREUM:old', symbol: 'SKY', network: 'ETHEREUM' } as unknown as WatchItem;
    const d = reconcileWatchlist([prevItem], ev, new Set(), '2026-12-07T00:00:00Z');
    expect(d.next).toHaveLength(0);
    expect(d.removed).toEqual([{ id: 'ETHEREUM:old', symbol: 'SKY', reasonSk: 'Ethereum L1 je pre DCA zakázané (len dávkové presuny)' }]);
  });
  it('Ethereum L1 only for batch transfers: wstETH ≥ $1,000, PAXG/XAUT ≥ $3,000', () => {
    expect(l1BatchTransferAllowed('wstETH', 999)).toBe(false);
    expect(l1BatchTransferAllowed('wstETH', 1000)).toBe(true);
    expect(l1BatchTransferAllowed('PAXG', 2999)).toBe(false);
    expect(l1BatchTransferAllowed('XAUT', 5000)).toBe(true);
    expect(l1BatchTransferAllowed('SKY', 1e6)).toBe(false);
  });
});

describe('Phase 7 — real Graham & Buffett metrics for xStocks', () => {
  const stock = (o: Partial<DiscoveryCandidate>) => cand({ assetClass: 'TOKENIZED_STOCK', network: 'SOLANA', ownerEarningsUsd: null, marketCapUsd: null, fdvUsd: null, ...o });
  it('P/E = price / TTM EPS, Graham V = EPS × (8.5 + 2g), ROE shown, MoS signed', () => {
    const v = valueCandidate(stock({ priceUsd: 245, epsTtm: 10, roePct: 28, epsGrowth5yPct: 12, trendValueUsd: 200 }));
    expect(v.method).toBe('GRAHAM_EPS');
    expect(v.pe).toBe(24.5);
    expect(v.noteSk).toBe('Graham/Buffett: P/E 24.5× · ROE 28 %');
    expect(v.intrinsicPriceUsd).toBe(285); // 10 × (8.5 + 2 × 10)
    expect(v.marginOfSafetyPct).toBeCloseTo((1 - 245 / 285) * 100, 1);
  });
  it('loss-making → no Graham value (never invented); API down → labelled fallback', () => {
    const loss = valueCandidate(stock({ priceUsd: 100, epsTtm: -1, roePct: -5, trendValueUsd: 90 }));
    expect(loss.intrinsicPriceUsd).toBeNull();
    expect(loss.noteSk).toMatch(/P\/E — \(strata\)/);
    const fb = valueCandidate(stock({ priceUsd: 100, trendValueUsd: 90 }));
    expect(fb.method).toBe('TREND_VALUE_PROXY');
    expect(fb.noteSk).toBe('Fallback: 5R medián ceny');
  });
  it('SEC fundamentals file older than 200 days is treated as unavailable', () => {
    const f = { source: 's', generatedAt: '2026-12-01T00:00:00Z', tickers: {} };
    expect(usableSecFundamentals(f, Date.parse('2026-12-07T00:00:00Z'))).toBe(f);
    expect(usableSecFundamentals(f, Date.parse('2027-08-01T00:00:00Z'))).toBeNull();
    expect(usableSecFundamentals(null)).toBeNull();
  });
});

describe('Phase 7 — MSTRx exception under 200W SMA', () => {
  it('mNAV ≤ 0.85× and 7D > −15 % → up to 15 % of the BTC part (smooth), else paused', () => {
    expect(mstrxBearBtcCarveRatio(0.86)).toBe(0);
    expect(mstrxBearBtcCarveRatio(0.85)).toBe(0);
    expect(mstrxBearBtcCarveRatio(0.8)).toBeCloseTo(0.075, 9);
    expect(mstrxBearBtcCarveRatio(0.6)).toBe(0.15);
    expect(mstrxBearBtcCarveRatio(null)).toBe(0);
    expect(evaluateMstrx({ mnavLive: null, mnavLastKnown: null, change7dPct: 0, gateOpen: false }).allowedDca).toBe(false);
    expect(evaluateMstrx({ mnavLive: 0.8, mnavLastKnown: null, change7dPct: -15, gateOpen: false }).allowedDca).toBe(false);
    const ok = evaluateMstrx({ mnavLive: 0.8, mnavLastKnown: null, change7dPct: -14, gateOpen: false });
    expect(ok.allowedDca).toBe(true);
    expect(ok.reasonSk).toMatch(/max 15 %/);
    for (let m = 0.6; m < 0.86; m += 0.01) expect(Math.abs(mstrxBearBtcCarveRatio(m + 0.01) - mstrxBearBtcCarveRatio(m))).toBeLessThanOrEqual(0.0151);
  });
});
