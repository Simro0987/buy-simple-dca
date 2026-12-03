import { describe, expect, it } from 'vitest';
import { evaluateLimitAutoFills, buildAutoFillTag } from '@/lib/limitAutoFill';
import {
  computeAssetCardAnalytics,
  computeWbtcRiskAndContrarianCheck,
} from '@/lib/portfolioAnalytics';
import { evaluateDefiBrain } from '@/lib/defiBrain';
import { ASSET_MAP, type AdvisorLimitOrder, type AdvisorTransaction, type MarketCache } from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { DefiSaverLeverageResult } from '@/lib/leverageEngine';
import type { DcaHoldingRow, PortfolioAndRotationResult } from '@/lib/rotationEngine';

const mockCycle = (overrides: Partial<CycleEvaluationResult> = {}): CycleEvaluationResult => ({
  sBtc: 34,
  phase: 'ACCUMULATION',
  noSellLock: true,
  zone: { id: 'VALUE', labelSk: 'Hodnota', tone: 'emerald', min: 20, max: 45 },
  btcUnder200wSma: true,
  athDrawdownPct: -28,
  statePatch: null,
  ...overrides,
} as CycleEvaluationResult);

const mockLeverage = (overrides: Partial<DefiSaverLeverageResult> = {}): DefiSaverLeverageResult => ({
  currentLtvPct: 24,
  currentHealthFactor: 3.2,
  currentLeverage: 1.24,
  targetLeverage: 1.25,
  currentRatioPct: 416,
  liquidationPriceUsd: 35000,
  highBorrowApyWarning: false,
  borrowApyBadgeSk: 'Aave 4,2 %',
  targetReasonSk: 'OK',
  aaveUsdcBorrowApy: 4.2,
  equity: {
    coldStorageBtc: 0.5,
    arbWbtc: 0.25,
    defiDebtUsdc: 5000,
    netAaveBtc: 0.19,
    totalCoreBtc: 0.69,
  },
  autoRepay: { triggerRatioPct: 175, targetRatioPct: 210 },
  autoBoost: { enabled: false, triggerRatioPct: 400, targetRatioPct: 350, statusLabelSk: 'Vypnuté' },
  rebalance: { action: 'HOLD', actionUsdc: 0, headlineSk: 'Držať', detailSk: 'V pásme' },
  ...overrides,
} as DefiSaverLeverageResult);

describe('Phase 4.12 — Limit Auto-Fill Engine (limitAutoFill.ts)', () => {
  const baseOrder: AdvisorLimitOrder = {
    id: 'lim-101',
    created_at: '2026-12-01T10:00:00.000Z',
    expires_at: '2026-12-08T10:00:00.000Z',
    asset_symbol: 'SOL',
    network: 'SOLANA',
    dex_venue: 'Jupiter',
    target_price_usd: 150,
    order_usd: 75,
    status: 'OPEN',
    filled_at: null,
  };

  it('automatically fills OPEN limit order when live price <= target_price_usd and emits BUY_LIMIT tx + Slovak toast', () => {
    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 148.5, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [],
      nowIso: '2026-12-03T01:00:00.000Z',
    });

    expect(res.matches).toHaveLength(1);
    expect(res.matches[0].symbol).toBe('SOL');
    expect(res.matches[0].quantity).toBeCloseTo(0.5, 6);
    expect(res.matches[0].toastSk).toContain('✓ SOL LIMIT automaticky naplnený');
    expect(res.updatedLimitOrders[0].status).toBe('FILLED');
    expect(res.newTransactions).toHaveLength(1);
    expect(res.newTransactions[0].tx_type).toBe('BUY_LIMIT');
    expect(res.newTransactions[0].note).toContain(buildAutoFillTag('lim-101'));
  });

  it('does NOT fill when live price is strictly above target_price_usd', () => {
    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 155.25, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [],
    });

    expect(res.matches).toHaveLength(0);
    expect(res.newTransactions).toHaveLength(0);
    expect(res.updatedLimitOrders[0].status).toBe('OPEN');
  });

  it('is strictly idempotent and never double-fills an order already recorded in transactions', () => {
    const existingTx: AdvisorTransaction = {
      id: 'tx-already',
      created_at: '2026-12-03T00:00:00.000Z',
      tx_type: 'BUY_LIMIT',
      asset_symbol: 'SOL',
      quantity: 0.5,
      price_usd: 150,
      total_usd: 75,
      btc_price_at_tx: 88000,
      price_in_btc: 0.0017,
      benchmark_btc_qty: 0.00085,
      note: `Auto-Fill 7D limit (Jupiter) ${buildAutoFillTag('lim-101')}`,
    };

    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 140, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [existingTx],
    });

    expect(res.matches).toHaveLength(0);
    expect(res.newTransactions).toHaveLength(0);
    expect(res.updatedLimitOrders[0].status).toBe('FILLED');
  });
});

describe('Phase 4.12 — WBTC Risk Check & WACB / TP1-TP3 Ladder', () => {
  it('flags WBTC/BTC peg warning when deviation exceeds 0.5% and stays OK within 0.5%', () => {
    const okMarket = {
      btc_price_usd: 90000,
      btc_atr_14: 2700,
      payload: { assets: { WBTC: { price_usd: 89910 } } },
    } as unknown as MarketCache;

    const okRes = computeWbtcRiskAndContrarianCheck({
      market: okMarket,
      cycle: mockCycle(),
      leverage: mockLeverage(),
    });
    expect(okRes.pegWarning).toBe(false);
    expect(okRes.pegDeviationPct).toBeLessThanOrEqual(0.5);

    const depegMarket = {
      btc_price_usd: 90000,
      btc_atr_14: 6000,
      payload: { assets: { WBTC: { price_usd: 89000 } } }, // 1.11% depeg
    } as unknown as MarketCache;

    const warnRes = computeWbtcRiskAndContrarianCheck({
      market: depegMarket,
      cycle: mockCycle({ noSellLock: false, sBtc: 65 }),
      leverage: mockLeverage({ currentLtvPct: 31 }),
    });
    expect(warnRes.pegWarning).toBe(true);
    expect(warnRes.pegDeviationPct).toBeGreaterThan(0.5);
  });

  it('computes deterministic WACB, TP1 (+15%), TP2 (+30%), TP3 (+50%), lock pill, and rotation targets', () => {
    const solRow: DcaHoldingRow = {
      asset: ASSET_MAP.SOL,
      quantity: 10,
      priceUsd: 110, // +10% above WACB $100 -> below +15% TP1 limit
      valueUsd: 1100,
      avgCostUsd: 100,
      pnlUsdPct: 10,
      shareOfDcaPct: 20,
      gainVsBtcPct: 5,
      altBtcPercentile2y: 45,
    };

    const txs: AdvisorTransaction[] = [
      {
        id: 't1',
        created_at: '2026-11-01T00:00:00.000Z',
        tx_type: 'BUY_DCA',
        asset_symbol: 'SOL',
        quantity: 5,
        price_usd: 80,
        total_usd: 400,
        btc_price_at_tx: 80000,
        price_in_btc: 0.001,
        benchmark_btc_qty: 0.005,
        note: null,
      },
      {
        id: 't2',
        created_at: '2026-11-15T00:00:00.000Z',
        tx_type: 'BUY_LIMIT',
        asset_symbol: 'SOL',
        quantity: 5,
        price_usd: 120,
        total_usd: 600,
        btc_price_at_tx: 85000,
        price_in_btc: 0.0014,
        benchmark_btc_qty: 0.007,
        note: null,
      },
    ];

    const custody: PortfolioAndRotationResult['custody'] = {
      coldStorageBtc: 0.5,
      arbWbtc: 0.25,
      debtInBtc: 0.05,
      netAaveBtc: 0.2,
      totalCoreBtc: 0.7,
      coldStorageUsd: 45000,
      netAaveUsd: 18000,
      coldSharePct: 71.4,
      arbSharePct: 28.6,
      skimAndLockAlert: false,
      excessArbWbtc: 0,
      excessArbWbtcUsd: 0,
      pendingColdStorageUsd: 0,
      coldBatchReady: false,
      coldBatchProgressPct: 0,
    };

    const analytics = computeAssetCardAnalytics({
      row: solRow,
      transactions: txs,
      market: { btc_price_usd: 90000, fear_greed_index: 42, payload: { assets: { SOL: { price_usd: 110, rsi_14: 52, sma_200: 105, change_7d_pct: 4 } } } } as unknown as MarketCache,
      custody,
      leverage: mockLeverage(),
      noSellLock: false,
    });

    // WACB = ($400 + $600) / (5 + 5) = $100
    expect(analytics.tpLadder.wacbUsd).toBe(100);
    expect(analytics.tpLadder.tp1Usd).toBe(115);
    expect(analytics.tpLadder.tp2Usd).toBe(130);
    expect(analytics.tpLadder.tp3Usd).toBe(150);
    expect(analytics.tpLadder.tpLocked).toBe(true);
    expect(analytics.tpLadder.tpLockReasonSk).toContain('Zisk pod limitom (+15 %)');
    expect(analytics.tpLadder.rotationTargetSk).toBe('Smerovať do: WBTC (Arbitrum) →');
    expect(analytics.fiveFactors).toHaveLength(5);
  });
});

describe('Phase 4.12 — 4-Layer DeFi Brain (200D SMA Boost Lock, 78% LTV Liquidation, Refinancing Alert)', () => {
  it('hard-locks Boost below 200D SMA and computes exact 78% LTV liquidation price', () => {
    const brain = evaluateDefiBrain({
      btcPriceUsd: 78000,
      btc200dSma: 85000, // BTC < 200D SMA -> hard lock!
      coldStorageBtc: 0.5,
      defiCollateralWbtc: 0.5, // $39,000 collateral
      defiDebtUsdc: 12000, // 30.77% LTV -> triggers LTV >= 30% warning!
      aaveUsdcBorrowApy: 6.2,
      compoundUsdcBorrowApy: 4.1, // Spread = 2.1% > 1.5% -> Refinancing Alert!
      sBtc: 38,
      fearGreedIndex: 35,
      athPriceUsd: 110000,
    });

    expect(brain.boostLockedBelow200dSma).toBe(true);
    expect(brain.maxAllowedLeverage).toBe(1.0);
    expect(brain.boostLockBannerSk).toContain('pod 200D SMA');
    expect(brain.ltvWarningActive).toBe(true);
    expect(brain.refinancingAlertActive).toBe(true);
    expect(brain.apySpreadPct).toBeCloseTo(2.1, 2);

    // Liquidation Price (78% LTV) = 12000 / (0.5 * 0.78) = 30769.23
    expect(brain.liquidationPrice78Usd).toBeCloseTo(30769.23, 2);
    expect(brain.unwindLadder).toHaveLength(3);
  });

  it('unlocks Boost above 200D SMA and suppresses Refinancing Alert when spread <= 1.5%', () => {
    const brain = evaluateDefiBrain({
      btcPriceUsd: 95000,
      btc200dSma: 85000,
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.33,
      defiDebtUsdc: 5000,
      aaveUsdcBorrowApy: 5.0,
      compoundUsdcBorrowApy: 4.0, // Spread = 1.0% <= 1.5%
      sBtc: 52,
      fearGreedIndex: 55,
    });

    expect(brain.boostLockedBelow200dSma).toBe(false);
    expect(brain.maxAllowedLeverage).toBe(1.33);
    expect(brain.ltvWarningActive).toBe(false);
    expect(brain.refinancingAlertActive).toBe(false);
    expect(brain.liveGuardianPhase).toBe('PHASE_0_STABLE');
  });
});
