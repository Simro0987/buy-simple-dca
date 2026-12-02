import { describe, expect, it } from 'vitest';
import {
  ADVISOR_ASSETS,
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
import { derivePortfolioAndRotations } from '@/lib/rotationEngine';
import { evaluateCapitulationAndStressTest } from '@/lib/capitulationEngine';
import { evaluateVaultEngine } from '@/lib/vaultEngine';
import { buildDeterministicJsonReport, buildTransactionsCsv } from '@/lib/exportUtils';

function makeMarketFixture(overrides?: Partial<MarketCache> & { assetOverrides?: Partial<Record<AdvisorSymbol, Partial<AssetMarketMetrics>>> }): MarketCache {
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

describe('Phase 1 — Exact 13-Asset Registry', () => {
  it('contains exact 9 DCA assets and 4 Vault assets on Arbitrum & Solana only', () => {
    expect(ADVISOR_ASSETS).toHaveLength(13);
    expect(DCA_ASSETS).toHaveLength(9);
    expect(VAULT_ASSETS).toHaveLength(4);
    expect(VAULT_ASSETS.map((a) => a.symbol)).toEqual(['sUSDS', 'GLDx', 'SPYx', 'BRK.Bx']);
    for (const a of ADVISOR_ASSETS) {
      expect(['ARBITRUM', 'SOLANA']).toContain(a.network);
    }
  });
});

describe('Phase 2 — Cycle Engine & Dynamic Scoring Engine', () => {
  it('enforces EWMA, +-2% MA hysteresis, 3-point S_BTC hysteresis, 50/52 BTC floor, and NO_SELL_LOCK', () => {
    expect(updateEwmaDuration(54.7, 40)).toBeCloseTo(48.09, 2);
    expect(applyMaHysteresis(98.5, 100, true)).toBe(true);   // stays above within -2%
    expect(applyMaHysteresis(97.5, 100, true)).toBe(false);  // drops below -2%
    expect(applyMaHysteresis(101.5, 100, false)).toBe(false); // stays below until +2%
    expect(applyMaHysteresis(102.5, 100, false)).toBe(true);
    expect(applyBtcFloorHysteresis(49.5, false)).toBe(true);
    expect(applyBtcFloorHysteresis(51.0, true)).toBe(true);   // stays active until >= 52%
    expect(applyBtcFloorHysteresis(52.1, true)).toBe(false);

    // 3-point zone hysteresis
    expect(resolveZoneWithHysteresis(66.5, 'NEUTRAL_HOLD').id).toBe('NEUTRAL_HOLD'); // < 65+3
    expect(resolveZoneWithHysteresis(68.5, 'NEUTRAL_HOLD').id).toBe('DELEVERAGE_WARN'); // >= 65+3

    // NO_SELL_LOCK triggers in Bear Market with S_BTC < 45 & > 35% drawdown from $126,198 ATH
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
      mstr_mnav: 0.80, // < 0.85 -> 50% carve from Core BTC
      assetOverrides: {
        SOL: { change_7d_pct: -12 }, // Falling-Knife Guard blocks SOL
        HYPE: { price_btc: 0.0001, alt_btc_20w_sma: 0.0002, alt_btc_90d_low: 0.0001 }, // Value-Trap blocks High-Beta
        AAVE: { price_btc: 0.002, alt_btc_20w_sma: 0.003, alt_btc_90d_low: 0.002 }, // Value-Trap 0.5x Satellite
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
    expect(scoring.bySymbol.MSTRx.mstrCarvePctOfBtc).toBe(50);

    const sumWeights = scoring.assets.reduce((s, a) => s + a.dynamicWeightPct, 0);
    expect(sumWeights).toBeCloseTo(100, 1);
  });
});

describe('Phase 3 — Execution Engine, 7D Limits & Rotation Engine', () => {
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

    // With $400 weekly input ($200 after 50% Brake), Core BTC remains in Top-N and redirects to sUSDS
    const plan = buildWeeklyExecutionPlan(400, 500, hotMarket, cycle, scoring);
    const btcOrder = plan.orders.find((o) => o.asset.symbol === 'BTC');
    expect(btcOrder?.executionSymbol).toBe('sUSDS');
    expect(btcOrder?.limitUsd).toBe(0);
    for (const o of plan.orders) {
      expect(o.totalUsd).toBeGreaterThanOrEqual(o.asset.minOrderUsd);
    }
  });

  it('strictly excludes 4 Vault assets from DCA weights & 100% BTC Benchmark, detects SKIM & LOCK and rotations', () => {
    const market = makeMarketFixture({ btc_price_usd: 100000, mstr_mnav: 2.1 });
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      cold_storage_btc: 0.5,
      defi_collateral_wbtc: 0.4, // 44.4% > 38% -> SKIM & LOCK
      initial_balances: {
        sUSDS: 50000, // huge vault balance MUST NOT pollute DCA weights or 50% BTC floor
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
        price_in_btc: 0.0005, // current is 140/100000 = 0.0014 (+180% vs BTC -> +50% trigger!)
        benchmark_btc_qty: 0.01,
        note: 'test',
      },
    ];
    const cycle = evaluateBtcCycle(state, market, 90);
    const port = derivePortfolioAndRotations(state, txs, market, cycle);

    // Vault $50k sUSDS + SPYx is NOT in DCA total (~$90k BTC + $2.3k MSTRx + $2.8k SOL = ~$95.1k)
    expect(port.totalDcaUsd).toBeLessThan(100000);
    expect(port.coreBtcSharePct).toBeGreaterThan(90);
    expect(port.custody.skimAndLockAlert).toBe(true);
    expect(port.custody.coldBatchReady).toBe(true);
    expect(port.vaultQuantities.sUSDS).toBe(50000);

    const solTrigger = port.rotationTriggers.find((t) => t.asset.symbol === 'SOL');
    const mstrTrigger = port.rotationTriggers.find((t) => t.asset.symbol === 'MSTRx');
    expect(solTrigger?.rotatePct).toBe(30);
    expect(mstrTrigger?.rotatePct).toBe(50);
  });
});

describe('Phase 4 — Capitulation Accelerator, Aave V3 Stress-Test, 80/20 Vault & Exports', () => {
  it('activates +12% / +15% Capitulation Accelerator, 200W SMA fallback, and Aave V3 -30% LTV > 55% warning', () => {
    const state: SystemState = {
      ...DEFAULT_SYSTEM_STATE,
      defi_collateral_wbtc: 1.0,
      defi_debt_usdc: 25000, // at $60k anchor -> -30% = $42k -> LTV = 25k/42k = 59.5% > 55% -> WARNING!
    };
    const deepCapMarket = makeMarketFixture({
      btc_price_usd: 50000, // 50k / 60k = 0.833 < 0.85 -> +15%
      btc_realized_price: 60000,
      mvrv_source: 'ONCHAIN',
    });
    const cap = evaluateCapitulationAndStressTest(state, deepCapMarket);
    expect(cap.anchorLabel).toBe('Realized Price');
    expect(cap.mvrvRatio).toBeLessThan(0.85);
    expect(cap.acceleratorActive).toBe(true);
    expect(cap.overrideDripInPct).toBe(15.0);
    expect(cap.acceleratorBadgeSk).toBe('EXTRÉMNA KAPITULÁCIA +15 %');
    expect(cap.historicalLevels.map((l) => l.dropPct)).toEqual([-13, -20, -28]);
    expect(cap.aaveStressTest.configured).toBe(true);
    expect(cap.aaveStressTest.defiSaverWarningActive).toBe(true);
    expect(cap.aaveStressTest.defiSaverWarningSk).toContain('Auto-Repay na DeFi Saveri');

    // Fallback when ONCHAIN fails
    const fallbackMarket = makeMarketFixture({
      btc_price_usd: 55000,
      btc_200w_sma: 60000,
      btc_realized_price: 0,
      mvrv_source: 'FALLBACK_200WSMA',
    });
    const capFb = evaluateCapitulationAndStressTest(state, fallbackMarket);
    expect(capFb.anchorLabel).toBe('200W SMA (fallback)');
    expect(capFb.overrideDripInPct).toBe(12.0);
    expect(capFb.acceleratorBadgeSk).toBe('AKCELERÁTOR +12 %');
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
      sUSDS: 1000,     // $1,050
      GLDx: 10,        // $2,600  -> Bear ammo = $3,650; +15% = $547.50 (fully covered by sUSDS!)
      SPYx: 100,       // $59,000 permanent -> MUST NEVER BE DRAWN
      'BRK.Bx': 100,   // $46,000 permanent -> MUST NEVER BE DRAWN
    });

    expect(vault.weeklyDrip.direction).toBe('DRIP_IN');
    expect(vault.weeklyDrip.ratePct).toBe(15.0);
    expect(vault.weeklyDrip.amountUsd).toBeCloseTo(3650 * 0.15, 1);
    expect(vault.weeklyDrip.inFromSusdsUsd).toBeCloseTo(vault.weeklyDrip.amountUsd, 1);
    expect(vault.weeklyDrip.inFromGldxUsd).toBe(0);

    // Solana batch bridge >= $500 + NYSE closed badge
    expect(vault.solanaBridge.ready).toBe(true);
    expect(vault.solanaBridge.nyseBadgeSk).toBe('ČAKÁ NA OTVORENIE NYSE (15:30 – 22:00 CET)');
    expect(vault.solanaBridge.gldxUsd).toBeCloseTo(600 * 0.4286, 1);
    expect(vault.solanaBridge.spyxUsd).toBeCloseTo(600 * 0.3714, 1);
    expect(vault.solanaBridge.brkbxUsd).toBeCloseTo(600 * 0.2, 1);
  });

  it('enforces 20% ARB WBTC floor stop-out on Drip OUT and builds valid UTF-8 BOM CSV + JSON snapshot', () => {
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
      defi_initial_collateral_wbtc: 1.0, // <= 20% -> STOP OUT!
    };
    const cycle = evaluateBtcCycle(state, hotMarket, 70);
    const cap = evaluateCapitulationAndStressTest(state, hotMarket);
    const vault = evaluateVaultEngine(state, hotMarket, cycle, cap, { sUSDS: 0, GLDx: 0, SPYx: 0, 'BRK.Bx': 0 });

    expect(vault.weeklyDrip.stoppedBy20PctFloor).toBe(true);
    expect(vault.weeklyDrip.amountUsd).toBe(0);
    expect(vault.weeklyDrip.stopBadgeSk).toBe('STOPKA ODLIVU (20 % zostatok ARB WBTC)');

    // Exports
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
    expect(csv).toContain('Týždenný nákup žľťč');

    const scoring = computeDynamicScores(hotMarket, cycle, { BTC: 70 }, true);
    const execution = buildWeeklyExecutionPlan(200, 0, hotMarket, cycle, scoring);
    const portfolio = derivePortfolioAndRotations(state, [], hotMarket, cycle);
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
    });
    expect(report.app).toBe('BTC Accumulation & Cycle Advisor');
    expect(report.dca_scoring_and_weights).toHaveLength(9);
    expect(report.vault_80_20.holdings).toHaveLength(4);
  });
});
