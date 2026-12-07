import { describe, expect, it } from 'vitest';
import {
  ADVISOR_ASSETS,
  ALL_DCA_ASSETS,
  DCA_ASSETS,
  DEFAULT_SYSTEM_STATE,
  VAULT_ASSETS,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type AssetMarketMetrics,
  type MarketCache,
  type SystemState,
} from '@/lib/advisorAssets';
import {
  applyBtcFloorHysteresis,
  applyMaHysteresis,
  evaluateBtcCycle,
  resolveZoneWithHysteresis,
  updateEwmaDuration,
} from '@/lib/cycleEngine';
import { computeDynamicScores } from '@/lib/scoringEngine';
import { buildWeeklyExecutionPlan } from '@/lib/executionEngine';
import { buildBenchmarkTimeSeries, derivePortfolioAndRotations } from '@/lib/rotationEngine';
import { evaluateCapitulationAndStressTest } from '@/lib/capitulationEngine';
import { evaluateVaultEngine } from '@/lib/vaultEngine';
import { evaluateDefiSaverLeverage } from '@/lib/leverageEngine';
import { buildDeterministicJsonReport, buildTransactionsCsv } from '@/lib/exportUtils';

function makeMarketFixture(
  overrides?: Partial<MarketCache> & {
    assetOverrides?: Partial<Record<AdvisorSymbol, Partial<AssetMarketMetrics>>>;
  },
): MarketCache {
  const btcPrice = overrides?.btc_price_usd ?? 70000;
  const baseAssets: Record<AdvisorSymbol, AssetMarketMetrics> = {
    BTC: { symbol: 'BTC', price_usd: btcPrice, price_btc: 1, change_24h_pct: -1, change_7d_pct: -2, atr_14d_usd: 2500, volatility_pct: 48, alt_btc_percentile_2y: null, alt_btc_20w_sma: null, alt_btc_90d_low: null, source: 'Binance', sanity_ok: true, sanity_reason: null },
    MSTRx: { symbol: 'MSTRx', price_usd: 115, price_btc: 115 / btcPrice, change_24h_pct: 1, change_7d_pct: -3, atr_14d_usd: 8, volatility_pct: 85, alt_btc_percentile_2y: 35, alt_btc_20w_sma: 110 / btcPrice, alt_btc_90d_low: 95 / btcPrice, source: 'Yahoo', sanity_ok: true, sanity_reason: null },
    wstETH: { symbol: 'wstETH', price_usd: 2800, price_btc: 2800 / btcPrice, change_24h_pct: 0.5, change_7d_pct: 2, atr_14d_usd: 120, volatility_pct: 58, alt_btc_percentile_2y: 25, alt_btc_20w_sma: 2700 / btcPrice, alt_btc_90d_low: 2400 / btcPrice, source: 'DefiLlama', sanity_ok: true, sanity_reason: null },
    SOL: { symbol: 'SOL', price_usd: 140, price_btc: 140 / btcPrice, change_24h_pct: 1.2, change_7d_pct: 4, atr_14d_usd: 8, volatility_pct: 70, alt_btc_percentile_2y: 40, alt_btc_20w_sma: 135 / btcPrice, alt_btc_90d_low: 115 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    AAVE: { symbol: 'AAVE', price_usd: 200, price_btc: 200 / btcPrice, change_24h_pct: 0.8, change_7d_pct: 3, atr_14d_usd: 11, volatility_pct: 72, alt_btc_percentile_2y: 30, alt_btc_20w_sma: 190 / btcPrice, alt_btc_90d_low: 165 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    LINK: { symbol: 'LINK', price_usd: 15, price_btc: 15 / btcPrice, change_24h_pct: -0.4, change_7d_pct: 1, atr_14d_usd: 0.9, volatility_pct: 68, alt_btc_percentile_2y: 28, alt_btc_20w_sma: 14.5 / btcPrice, alt_btc_90d_low: 12 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    HYPE: { symbol: 'HYPE', price_usd: 22, price_btc: 22 / btcPrice, change_24h_pct: 2, change_7d_pct: 5, atr_14d_usd: 1.8, volatility_pct: 95, alt_btc_percentile_2y: 35, alt_btc_20w_sma: 20 / btcPrice, alt_btc_90d_low: 16 / btcPrice, source: 'Hyperliquid', sanity_ok: true, sanity_reason: null },
    PENDLE: { symbol: 'PENDLE', price_usd: 4.5, price_btc: 4.5 / btcPrice, change_24h_pct: 1.5, change_7d_pct: 2, atr_14d_usd: 0.3, volatility_pct: 92, alt_btc_percentile_2y: 32, alt_btc_20w_sma: 4.2 / btcPrice, alt_btc_90d_low: 3.5 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    RENDER: { symbol: 'RENDER', price_usd: 6.5, price_btc: 6.5 / btcPrice, change_24h_pct: -0.5, change_7d_pct: 1, atr_14d_usd: 0.45, volatility_pct: 90, alt_btc_percentile_2y: 38, alt_btc_20w_sma: 6.1 / btcPrice, alt_btc_90d_low: 5.0 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    UNI: { symbol: 'UNI', price_usd: 9.2, price_btc: 9.2 / btcPrice, change_24h_pct: 0.5, change_7d_pct: 2, atr_14d_usd: 0.6, volatility_pct: 78, alt_btc_percentile_2y: 34, alt_btc_20w_sma: 8.8 / btcPrice, alt_btc_90d_low: 7.2 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    NEAR: { symbol: 'NEAR', price_usd: 4.8, price_btc: 4.8 / btcPrice, change_24h_pct: 0.9, change_7d_pct: 3, atr_14d_usd: 0.35, volatility_pct: 84, alt_btc_percentile_2y: 30, alt_btc_20w_sma: 4.5 / btcPrice, alt_btc_90d_low: 3.6 / btcPrice, source: 'Binance', sanity_ok: true, sanity_reason: null },
    BMNR: { symbol: 'BMNR', price_usd: 42, price_btc: 42 / btcPrice, change_24h_pct: 1.4, change_7d_pct: 4, atr_14d_usd: 3.2, volatility_pct: 95, alt_btc_percentile_2y: 28, alt_btc_20w_sma: 39 / btcPrice, alt_btc_90d_low: 31 / btcPrice, source: 'Yahoo', sanity_ok: true, sanity_reason: null },
    sUSDS: { symbol: 'sUSDS', price_usd: 1.05, price_btc: 1.05 / btcPrice, change_24h_pct: 0.01, change_7d_pct: 0.1, atr_14d_usd: 0.002, volatility_pct: 1, alt_btc_percentile_2y: null, alt_btc_20w_sma: null, alt_btc_90d_low: null, source: 'DefiLlama', sanity_ok: true, sanity_reason: null },
    GLDx: { symbol: 'GLDx', price_usd: 260, price_btc: 260 / btcPrice, change_24h_pct: 0.2, change_7d_pct: 1.1, atr_14d_usd: 3, volatility_pct: 14, alt_btc_percentile_2y: null, alt_btc_20w_sma: null, alt_btc_90d_low: null, source: 'Yahoo', sanity_ok: true, sanity_reason: null },
    SPYx: { symbol: 'SPYx', price_usd: 590, price_btc: 590 / btcPrice, change_24h_pct: 0.3, change_7d_pct: 0.8, atr_14d_usd: 6, volatility_pct: 15, alt_btc_percentile_2y: null, alt_btc_20w_sma: null, alt_btc_90d_low: null, source: 'Yahoo', sanity_ok: true, sanity_reason: null },
    'BRK.Bx': { symbol: 'BRK.Bx', price_usd: 460, price_btc: 460 / btcPrice, change_24h_pct: 0.1, change_7d_pct: 0.5, atr_14d_usd: 5, volatility_pct: 13, alt_btc_percentile_2y: null, alt_btc_20w_sma: null, alt_btc_90d_low: null, source: 'Yahoo', sanity_ok: true, sanity_reason: null },
  };

  if (overrides?.assetOverrides) {
    for (const [k, v] of Object.entries(overrides.assetOverrides)) {
      const sym = k as AdvisorSymbol;
      baseAssets[sym] = { ...baseAssets[sym], ...v };
    }
  }

  return {
    id: 'latest',
    updated_at: new Date().toISOString(),
    btc_price_usd: btcPrice,
    btc_200w_sma: overrides?.btc_200w_sma ?? 58000,
    btc_50w_sma: overrides?.btc_50w_sma ?? 82000,
    btc_200d_sma: overrides?.btc_200d_sma ?? 78000,
    btc_50d_ema: overrides?.btc_50d_ema ?? 68000,
    btc_weekly_rsi: overrides?.btc_weekly_rsi ?? 42,
    btc_realized_price: overrides?.btc_realized_price ?? 60000,
    mvrv_source: overrides?.mvrv_source ?? 'ONCHAIN',
    fear_greed_index: overrides?.fear_greed_index ?? 38,
    mstr_mnav: overrides?.mstr_mnav ?? 0.82,
    aave_usdc_borrow_apy: overrides?.aave_usdc_borrow_apy ?? 4.8,
    aave_apy_source: overrides?.aave_apy_source ?? 'DEFILLAMA_LIVE',
    nasdaq_open: overrides?.nasdaq_open ?? true,
    sanity_status: overrides?.sanity_status ?? 'OK',
    sanity_warnings: overrides?.sanity_warnings ?? [],
    payload: {
      assets: baseAssets,
      btc_ratio_200w_series: Array.from({ length: 100 }, (_, i) => 0.8 + i * 0.03),
      btc_rsi_4y_series: Array.from({ length: 100 }, (_, i) => 25 + i * 0.6),
      mstr_btc_holdings: 580955,
      mstr_diluted_shares: 305000000,
    },
  };
}

describe('Phase 1 & 4.7 — Asset Registry (9 Active + 3 Optional DCA, 4 Vault, HyperCore HYPE)', () => {
  it('contains 9 default active DCA assets, 3 toggleable optional DCA assets (UNI, NEAR, BMNR), 4 Vault assets, and HYPE on HYPEREVM', () => {
    expect(ADVISOR_ASSETS).toHaveLength(16);
    expect(ALL_DCA_ASSETS).toHaveLength(12);
    expect(DCA_ASSETS).toHaveLength(9);
    expect(VAULT_ASSETS).toHaveLength(4);
    expect(VAULT_ASSETS.map((a) => a.symbol)).toEqual(['sUSDS', 'GLDx', 'SPYx', 'BRK.Bx']);
    const hype = ALL_DCA_ASSETS.find((a) => a.symbol === 'HYPE');
    expect(hype?.network).toBe('HYPEREVM');
    expect(hype?.dexVenue).toContain('HyperCore');
    const optionalSymbols = ALL_DCA_ASSETS.filter((a) => !a.isActiveByDefault).map((a) => a.symbol);
    expect(optionalSymbols).toEqual(['UNI', 'NEAR', 'BMNR']);
  });
});

describe('Phase 2 — Cycle Engine & Dynamic Scoring Engine', () => {
  it('enforces EWMA, +-2% MA hysteresis, 3-point S_BTC hysteresis, 50/52 BTC floor, and NO_SELL_LOCK', () => {
    expect(updateEwmaDuration(54.7, 40)).toBeCloseTo(48.09, 2);
    expect(applyMaHysteresis(98.5, 100, true)).toBe(true);
    expect(applyMaHysteresis(97.5, 100, true)).toBe(false);
    expect(applyMaHysteresis(101.5, 100, false)).toBe(false);
    expect(applyMaHysteresis(102.5, 100, false)).toBe(true);
    expect(applyBtcFloorHysteresis(49.5, false)).toBe(true);
    expect(applyBtcFloorHysteresis(51.0, true)).toBe(true);
    expect(applyBtcFloorHysteresis(52.1, true)).toBe(false);

    expect(resolveZoneWithHysteresis(66.5, 'NEUTRAL_HOLD').id).toBe('NEUTRAL_HOLD');
    expect(resolveZoneWithHysteresis(68.5, 'NEUTRAL_HOLD').id).toBe('DELEVERAGE_WARN');

    const market = makeMarketFixture({ btc_price_usd: 70000, btc_weekly_rsi: 34 });
    const cycle = evaluateBtcCycle(DEFAULT_SYSTEM_STATE, market, 65, new Date('2026-12-02'));
    expect(cycle.phase).toBe('BEAR_MARKET');
    expect(cycle.drawdownFromAthPct).toBeGreaterThan(35);
    expect(cycle.sBtc).toBeLessThan(45);
    expect(cycle.noSellLock).toBe(true);
  });

  it('applies hard caps, Falling-Knife Guard, Value-Trap filter, and MSTRx carving summing to 100%', () => {
    const market = makeMarketFixture({
      btc_price_usd: 72000,
      btc_200w_sma: 58000,
      btc_50d_ema: 68000,
      mstr_mnav: 0.80,
      assetOverrides: {
        SOL: { change_7d_pct: -12 },
        HYPE: { price_btc: 0.0001, alt_btc_20w_sma: 0.0002, alt_btc_90d_low: 0.0001 },
        AAVE: { price_btc: 0.002, alt_btc_20w_sma: 0.003, alt_btc_90d_low: 0.002 },
      },
    });
    const cycle = evaluateBtcCycle(DEFAULT_SYSTEM_STATE, market, 65);
    const scoring = computeDynamicScores(market, cycle, { BTC: 65, LINK: 12.5 }, true);

    expect(scoring.bySymbol.SOL.eligible).toBe(false);
    expect(scoring.bySymbol.SOL.blockedReasonSk).toContain('Falling-Knife');
    expect(scoring.bySymbol.LINK.eligible).toBe(false);
    expect(scoring.bySymbol.LINK.blockedReasonSk).toContain('strop');
    expect(scoring.bySymbol.HYPE.eligible).toBe(false);
    expect(scoring.bySymbol.HYPE.valueTrapStatus).toBe('BLOCKED');
    expect(scoring.bySymbol.AAVE.valueTrapStatus).toBe('DAMPED_HALF');
    expect(scoring.bySymbol.MSTRx.mstrCarvePctOfBtc).toBe(15); // Phase 1: smooth carve max 15 % at mNAV ≤ 0.8×

    const sumWeights = scoring.assets.reduce((s, a) => s + a.dynamicWeightPct, 0);
    expect(sumWeights).toBeCloseTo(100, 1);
  });

  it('supports optional BMNR (PROXY 100% Market + NYSE gate) and HyperCore (HYPEREVM) routing when active', () => {
    const market = makeMarketFixture({
      btc_price_usd: 74000,
      btc_200w_sma: 58000,
      btc_50d_ema: 68000,
      nasdaq_open: false,
    });
    const cycle = evaluateBtcCycle(DEFAULT_SYSTEM_STATE, market, 70);
    const scoring = computeDynamicScores(
      market,
      cycle,
      { BTC: 70 },
      true,
      ['BTC', 'HYPE', 'BMNR'],
    );
    expect(scoring.bySymbol.BMNR.eligible).toBe(true);
    expect(scoring.bySymbol.BMNR.nasdaqWaiting).toBe(true);

    const plan = buildWeeklyExecutionPlan(300, 0, market, cycle, scoring);
    const bmnrOrder = plan.orders.find((o) => o.asset.symbol === 'BMNR');
    const hypeOrder = plan.orders.find((o) => o.asset.symbol === 'HYPE');
    expect(bmnrOrder?.marketSplitPct).toBe(100);
    expect(bmnrOrder?.limitUsd).toBe(0);
    expect(hypeOrder?.asset.network).toBe('HYPEREVM');
    expect(plan.hyperevmTotalUsd).toBeGreaterThan(0);
  });

  it('enforces Krok 0 (BTC < 200W SMA) by pausing BOTH High-Beta and Satellite altcoins and reflowing weekly USD into CORE (BTC)', () => {
    const bearBelow200wMarket = makeMarketFixture({
      btc_price_usd: 54000,
      btc_200w_sma: 60000,
      btc_50d_ema: 62000,
      btc_weekly_rsi: 31,
      mstr_mnav: 1.15, // no MSTRx discount -> 100% into CORE BTC
    });
    const cycle = evaluateBtcCycle(DEFAULT_SYSTEM_STATE, bearBelow200wMarket, 65);
    expect(cycle.phase).toBe('BEAR_MARKET');
    expect(cycle.above200wSma).toBe(false);

    const scoring = computeDynamicScores(bearBelow200wMarket, cycle, { BTC: 65 }, true);
    expect(scoring.krok0MacroGateClosed).toBe(true);

    // All Satellites AND High-Beta MUST be paused with 0% weight
    for (const sym of ['wstETH', 'SOL', 'AAVE', 'LINK', 'HYPE', 'PENDLE', 'RENDER'] as const) {
      expect(scoring.bySymbol[sym].eligible).toBe(false);
      expect(scoring.bySymbol[sym].dynamicWeightPct).toBe(0);
      expect(scoring.bySymbol[sym].blockedReasonSk).toContain('Krok 0');
    }

    // CORE (BTC) absorbs 100% of weekly allocation & records exact reflow
    expect(scoring.bySymbol.BTC.eligible).toBe(true);
    expect(scoring.bySymbol.BTC.dynamicWeightPct).toBe(100);
    expect(scoring.krok0ReflowWeightPct).toBeGreaterThan(50);

    const plan = buildWeeklyExecutionPlan(200, 0, bearBelow200wMarket, cycle, scoring);
    expect(plan.orders).toHaveLength(1);
    expect(plan.orders[0].asset.symbol).toBe('BTC');
    expect(plan.orders[0].totalUsd).toBe(200);
    expect(plan.krok0ReflowUsd).toBeGreaterThan(100);
    expect(plan.krok0ReflowUsd).toBeLessThanOrEqual(200);

    // Even when MSTR mNAV < 0.85 triggers contrarian MSTRx carve, redirected Satellite/High-Beta
    // reflow stays 100% in CORE (BTC), keeping CORE (BTC) dominant (>80%) while MSTRx stays 100% Market.
    const bearDiscountMarket = makeMarketFixture({
      btc_price_usd: 54000,
      btc_200w_sma: 60000,
      btc_50d_ema: 62000,
      btc_weekly_rsi: 31,
      mstr_mnav: 0.74,
    });
    const discountCycle = evaluateBtcCycle(DEFAULT_SYSTEM_STATE, bearDiscountMarket, 65);
    const discountScoring = computeDynamicScores(bearDiscountMarket, discountCycle, { BTC: 65 }, true);
    expect(discountScoring.bySymbol.BTC.dynamicWeightPct).toBeGreaterThan(80);
    expect(discountScoring.bySymbol.MSTRx.dynamicWeightPct).toBeLessThan(20);
    const discountPlan = buildWeeklyExecutionPlan(350, 0, bearDiscountMarket, discountCycle, discountScoring);
    const btcLine = discountPlan.orders.find((o) => o.asset.symbol === 'BTC');
    const mstrxLine = discountPlan.orders.find((o) => o.asset.symbol === 'MSTRx');
    // Phase 7: mNAV 0.74× ≤ 0.75× → full 15 % of the BTC part (350 × 0.15 = 52.5)
    expect(btcLine?.totalUsd).toBeCloseTo(297.5, 1);
    expect(mstrxLine?.totalUsd).toBeCloseTo(52.5, 1);
    expect(mstrxLine?.limitUsd).toBe(0);
    expect(mstrxLine?.marketSplitPct).toBe(100);
    expect(discountPlan.krok0ReflowUsd).toBeGreaterThan(250);
  });
});

describe('Phase 3 & 4.5/4.7 — Execution Engine, Net Equity Rotation & Alpha Chart', () => {
  it('applies Brake 50%, Core BTC redirect to sUSDS at S_BTC >= 72, and Top-N min orders', () => {
    const hotMarket = makeMarketFixture({
      btc_price_usd: 155000,
      btc_200w_sma: 55000,
      btc_50d_ema: 130000,
      btc_weekly_rsi: 80,
      fear_greed_index: 84,
      mstr_mnav: 1.4,
    });
    const state: SystemState = { ...DEFAULT_SYSTEM_STATE, cycle_phase: 'BULL_MARKET', last_low_date: '2024-01-01', last_low_price: 40000 };
    const cycle = evaluateBtcCycle(state, hotMarket, 65);
    expect(cycle.sBtc).toBeGreaterThanOrEqual(75);
    const scoring = computeDynamicScores(hotMarket, cycle, { BTC: 65 }, true);
    const smallPlan = buildWeeklyExecutionPlan(200, 500, hotMarket, cycle, scoring);
    expect(smallPlan.mode).toBe('BRAKE_50');
    expect(smallPlan.investedFromWeeklyUsd).toBe(100);
    expect(smallPlan.savedToReserveUsd).toBe(100);
    expect(smallPlan.redirectCoreBtcToSusds).toBe(true);
    for (const o of smallPlan.orders) {
      expect(o.totalUsd).toBeGreaterThanOrEqual(o.asset.minOrderUsd);
    }

    const plan = buildWeeklyExecutionPlan(400, 500, hotMarket, cycle, scoring);
    const btcOrder = plan.orders.find((o) => o.asset.symbol === 'BTC');
    expect(btcOrder?.executionSymbol).toBe('sUSDS');
    expect(btcOrder?.limitUsd).toBe(0);
    for (const o of plan.orders) {
      expect(o.totalUsd).toBeGreaterThanOrEqual(o.asset.minOrderUsd);
    }
  });

  it('uses Net Equity (subtracts Aave USDC debt) for Core BTC share & benchmark and builds real Alpha time-series', () => {
    const market = makeMarketFixture({ btc_price_usd: 100000, mstr_mnav: 2.1 });
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      cold_storage_btc: 0.4,
      defi_collateral_wbtc: 0.5, // gross = 0.9 BTC ($90k), debt = $20k -> net = 0.7 BTC ($70k)
      defi_debt_usdc: 20000,
      initial_balances: {
        sUSDS: 50000, // vault MUST NOT pollute DCA weights
        SPYx: 50,
        MSTRx: 20,
      },
    };
    const txs: AdvisorTransaction[] = [
      {
        id: '1',
        created_at: '2026-01-01T00:00:00Z',
        tx_type: 'BUY_DCA',
        asset_symbol: 'SOL',
        quantity: 20,
        price_usd: 50,
        total_usd: 1000,
        btc_price_at_tx: 100000,
        price_in_btc: 0.0005,
        benchmark_btc_qty: 0.01,
        note: 'test',
      },
      {
        id: '2',
        created_at: '2026-02-01T00:00:00Z',
        tx_type: 'STAKING_YIELD',
        asset_symbol: 'SOL',
        quantity: 1,
        price_usd: 140,
        total_usd: 140,
        btc_price_at_tx: 100000,
        price_in_btc: 0.0014,
        benchmark_btc_qty: 0,
        note: 'staking yield',
      },
    ];
    const cycle = evaluateBtcCycle(state, market, 90);
    const port = derivePortfolioAndRotations(state, txs, market, cycle);

    // Core BTC Net Equity = 0.70 BTC ($70,000), NOT 0.90 BTC ($90,000)
    expect(port.custody.netCoreBtc).toBeCloseTo(0.7, 6);
    expect(port.custody.grossCoreBtc).toBeCloseTo(0.9, 6);
    expect(port.dcaBySymbol.BTC.valueUsd).toBeCloseTo(70000, 1);
    expect(port.dcaBySymbol.SOL.quantity).toBe(21); // 20 bought + 1 staking yield
    expect(port.benchmark.benchmarkBtc).toBeCloseTo(0.01, 6); // staking yield did not inflate benchmark

    // Real time-series replay produces >= 2 points (Jan + Feb + Live Today)
    const series = buildBenchmarkTimeSeries(
      txs,
      { BTC: 100000, SOL: 140 },
      state,
      new Date('2026-12-02T12:00:00Z'),
    );
    expect(series.length).toBeGreaterThanOrEqual(3);
    expect(series[series.length - 1].label).toBe('Dnes');
  });
});

describe('Phase 4 & 4.5-4.8 — Capitulation, Vault, Leverage/Sentinel/Briefing Exports', () => {
  it('activates +12% / +15% Capitulation Accelerator, 200W SMA fallback, and Aave V3 -30% LTV > 55% warning', () => {
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      defi_collateral_wbtc: 1.0,
      defi_debt_usdc: 25000,
    };
    const deepCapMarket = makeMarketFixture({
      btc_price_usd: 50000,
      btc_realized_price: 60000,
      mvrv_source: 'ONCHAIN',
    });
    const cap = evaluateCapitulationAndStressTest(state, deepCapMarket);
    expect(cap.anchorLabel).toBe('Realized Price');
    expect(cap.mvrvRatio).toBeLessThan(0.85);
    expect(cap.acceleratorActive).toBe(true);
    expect(cap.overrideDripInPct).toBe(15.0);
    expect(cap.aaveStressTest.defiSaverWarningActive).toBe(true);

    const fallbackMarket = makeMarketFixture({
      btc_price_usd: 55000,
      btc_200w_sma: 60000,
      btc_realized_price: 0,
      mvrv_source: 'FALLBACK_200WSMA',
    });
    const capFb = evaluateCapitulationAndStressTest(state, fallbackMarket);
    expect(capFb.anchorLabel).toBe('200W SMA (fallback)');
    expect(capFb.overrideDripInPct).toBe(12.0);
  });

  it('draws strictly from 80% Bear-ammo (sUSDS before GLDx), never touches SPYx/BRK.Bx, and splits $500+ Solana bridge', () => {
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      pending_solana_bridge_usd: 600,
      defi_collateral_wbtc: 1.0,
      defi_initial_collateral_wbtc: 1.0,
    };
    const capMarket = makeMarketFixture({
      btc_price_usd: 50000,
      btc_realized_price: 60000,
      mvrv_source: 'ONCHAIN',
      nasdaq_open: false,
    });
    const cycle = evaluateBtcCycle(state, capMarket, 70);
    const cap = evaluateCapitulationAndStressTest(state, capMarket);
    const vault = evaluateVaultEngine(state, capMarket, cycle, cap, {
      sUSDS: 1000,
      GLDx: 10,
      SPYx: 100,
      'BRK.Bx': 100,
    });

    expect(vault.weeklyDrip.direction).toBe('DRIP_IN');
    expect(vault.weeklyDrip.ratePct).toBe(15.0);
    expect(vault.weeklyDrip.inFromGldxUsd).toBe(0);
    expect(vault.solanaBridge.ready).toBe(true);
    expect(vault.solanaBridge.nyseBadgeSk).toBe('ČAKÁ NA OTVORENIE NYSE (15:30 – 22:00 CET)');
  });

  it('enforces 20% ARB WBTC floor stop-out and includes leverage, sentinel & briefing in JSON export', () => {
    const hotMarket = makeMarketFixture({
      btc_price_usd: 165000,
      btc_200w_sma: 55000,
      btc_50d_ema: 140000,
      btc_weekly_rsi: 84,
    });
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      cycle_phase: 'BULL_MARKET',
      last_low_date: '2024-01-01',
      last_low_price: 40000,
      defi_collateral_wbtc: 0.19,
      defi_initial_collateral_wbtc: 1.0,
    };
    const cycle = evaluateBtcCycle(state, hotMarket, 70);
    const cap = evaluateCapitulationAndStressTest(state, hotMarket);
    const vault = evaluateVaultEngine(state, hotMarket, cycle, cap, { sUSDS: 0, GLDx: 0, SPYx: 0, 'BRK.Bx': 0 });

    expect(vault.weeklyDrip.stoppedBy20PctFloor).toBe(true);
    expect(vault.weeklyDrip.amountUsd).toBe(0);

    const csv = buildTransactionsCsv([
      {
        id: 'tx-1',
        created_at: '2026-12-02T12:00:00Z',
        tx_type: 'BUY_DCA',
        asset_symbol: 'BTC',
        quantity: 0.002,
        price_usd: 100000,
        total_usd: 200,
        btc_price_at_tx: 100000,
        price_in_btc: 1,
        benchmark_btc_qty: 0.002,
        note: 'Týždenný nákup žľťč',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Tieňové BTC pre benchmark');

    const scoring = computeDynamicScores(hotMarket, cycle, { BTC: 70 }, true);
    const execution = buildWeeklyExecutionPlan(200, 0, hotMarket, cycle, scoring);
    const portfolio = derivePortfolioAndRotations(state, [], hotMarket, cycle);
    const leverage = evaluateDefiSaverLeverage({
      coldStorageBtc: state.cold_storage_btc,
      defiCollateralWbtc: state.defi_collateral_wbtc,
      defiDebtUsdc: state.defi_debt_usdc,
      btcPriceUsd: 165000,
      sBtc: cycle.sBtc,
      aaveUsdcBorrowApy: 4.8,
      anchorPriceUsd: cap.anchorPriceUsd,
    });
    const report = buildDeterministicJsonReport({
      state,
      market: hotMarket,
      cycle,
      capitulation: cap,
      scoring,
      execution,
      portfolio,
      vault,
      limitOrders: [],
      leverage,
      protocolAlerts: [
        {
          id: 's1',
          checked_at: '2026-12-02T06:00:00Z',
          protocol_key: 'aave-v3-arbitrum',
          protocol_label: 'Aave V3',
          tvl_usd: 12000000000,
          tvl_change_24h_pct: -1.1,
          peg_price_usd: null,
          peg_deviation_pct: null,
          severity: 'OK',
          message: 'Aave V3 stabilné',
        },
      ],
      latestBriefing: {
        id: 'b1',
        created_at: '2026-12-02T07:00:00Z',
        provider_model: 'gemini-2.5-flash',
        s_btc_snapshot: cycle.sBtc,
        regime_snapshot: cycle.phase,
        macro_shield_active: true,
        macro_shield_reasons: ['FOMC'],
        summary_bullets: ['Trh je v zóne opatrnosti.'],
        risk_warnings: [],
        action_checklist: ['Skontroluj 7D limity.'],
        sanitized_headlines: [],
      },
    });
    expect(report.app).toBe('BTC Accumulation & Cycle Advisor');
    expect(report.dca_scoring_and_weights).toHaveLength(9);
    expect(report.vault_80_20.holdings).toHaveLength(4);
    expect(report.leverage_defi_saver?.target_leverage).toBe(1.0);
    expect(report.protocol_sentinel.overall_status).toBe('OK');
    expect(report.latest_ai_briefing?.macro_shield_active).toBe(true);
  });
});
