import { describe, expect, it } from 'vitest';
import {
  computeBtcBuySplit,
  computeCoreBtcEquity,
  evaluateDefiSaverLeverage,
} from '@/lib/leverageEngine';

describe('leverageEngine — DeFi Saver & Net Equity (Phase 4.5)', () => {
  it('computes Net Core BTC equity accurately without double-counting borrowed WBTC', () => {
    const eq = computeCoreBtcEquity({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.5,
      defiDebtUsdc: 17000,
      btcPriceUsd: 100000,
    });

    expect(eq.grossCoreBtc).toBeCloseTo(1.17, 6);
    expect(eq.debtInBtc).toBeCloseTo(0.17, 6);
    expect(eq.netAaveBtc).toBeCloseTo(0.33, 6);
    expect(eq.netCoreBtc).toBeCloseTo(1.0, 6);
    expect(eq.coldSharePct).toBeCloseTo(67.0, 1);
    expect(eq.aaveSharePct).toBeCloseTo(33.0, 1);
  });

  it('forces 1.0x unwind when live Aave V3 USDC borrow APY exceeds 10% (Carry-Cost Guard)', () => {
    const res = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.45,
      defiDebtUsdc: 12000,
      btcPriceUsd: 100000,
      sBtc: 10,
      aaveUsdcBorrowApy: 12.4,
      anchorPriceUsd: 55000,
    });

    expect(res.highBorrowApyWarning).toBe(true);
    expect(res.targetLeverage).toBe(1.0);
    expect(res.autoBoost.enabled).toBe(false);
    expect(res.rebalance.action).toBe('REPAY_FULL');
    expect(res.rebalance.actionUsdc).toBe(12000);
  });

  it('outputs exact DeFi Saver Auto-Repay (175% -> 210%) and Auto-Boost (400% -> 350%) parameters & stress repay', () => {
    const res = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.44,
      defiDebtUsdc: 11000,
      btcPriceUsd: 100000,
      sBtc: 18, // < 25 -> target 1.4x
      aaveUsdcBorrowApy: 5.1,
      anchorPriceUsd: 60000,
    });

    expect(res.highBorrowApyWarning).toBe(false);
    expect(res.targetLeverage).toBe(1.4);
    expect(res.currentRatioPct).toBeCloseTo(400, 0);
    expect(res.autoRepay.triggerRatioPct).toBe(175);
    expect(res.autoRepay.targetRatioPct).toBe(210);
    expect(res.autoRepay.triggerLtvPct).toBeCloseTo(57.1, 1);
    expect(res.autoRepay.targetLtvPct).toBeCloseTo(47.6, 1);
    expect(res.autoRepay.stressPriceUsd).toBe(42000);
    // At $42,000, collateral = 0.44 * 42000 = $18,480; 55% safe debt = $10,164 -> repay = $836
    expect(res.autoRepay.safeRepayForStressUsd).toBeCloseTo(836, 0);
    expect(res.autoBoost.enabled).toBe(true);
    expect(res.autoBoost.triggerRatioPct).toBe(400);
    expect(res.autoBoost.targetRatioPct).toBe(350);
  });

  it('respects +/-0.05x deadband (HOLD) and computes exact BOOST, REPAY_PARTIAL, and REPAY_FULL USD amounts', () => {
    // 1) Inside 1.40x +-0.05x deadband (1.38x) -> HOLD
    const holdRes = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.4554,
      defiDebtUsdc: 12540, // net = 33000, gross = 45540 -> 1.38x
      btcPriceUsd: 100000,
      sBtc: 18, // target 1.4x
      aaveUsdcBorrowApy: 4.5,
      anchorPriceUsd: 55000,
    });
    expect(holdRes.rebalance.action).toBe('HOLD');
    expect(holdRes.rebalance.actionUsdc).toBe(0);

    // 2) Under-leveraged: 1.0x when target is 1.4x -> BOOST by 0.4 * netAaveUsd
    const boostRes = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.33,
      defiDebtUsdc: 0,
      btcPriceUsd: 100000,
      sBtc: 10, // target 1.4x
      aaveUsdcBorrowApy: 4.5,
      anchorPriceUsd: 55000,
    });
    expect(boostRes.rebalance.action).toBe('BOOST');
    expect(boostRes.rebalance.actionUsdc).toBeCloseTo(13200, 0);

    // 3) Over-leveraged: 1.55x when target is 1.4x -> REPAY_PARTIAL
    const repayPartial = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.5115,
      defiDebtUsdc: 18150, // net = 33000, lev = 1.55x -> ideal debt = 13200 -> repay 4950
      btcPriceUsd: 100000,
      sBtc: 18,
      aaveUsdcBorrowApy: 4.5,
      anchorPriceUsd: 55000,
    });
    expect(repayPartial.rebalance.action).toBe('REPAY_PARTIAL');
    expect(repayPartial.rebalance.actionUsdc).toBeCloseTo(4950, 0);

    // 4) S_BTC >= 65 (De-Leverage Zone) -> REPAY_FULL
    const fullRepay = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.4,
      defiDebtUsdc: 7000,
      btcPriceUsd: 100000,
      sBtc: 68,
      aaveUsdcBorrowApy: 4.5,
      anchorPriceUsd: 55000,
    });
    expect(fullRepay.targetLeverage).toBe(1.0);
    expect(fullRepay.rebalance.action).toBe('REPAY_FULL');
    expect(fullRepay.rebalance.actionUsdc).toBe(7000);

    // 5) Early Bear (25 <= S_BTC < 40) -> protective 1.0x spot mode
    const earlyBear = evaluateDefiSaverLeverage({
      coldStorageBtc: 0.67,
      defiCollateralWbtc: 0.4,
      defiDebtUsdc: 5000,
      btcPriceUsd: 100000,
      sBtc: 32,
      aaveUsdcBorrowApy: 4.5,
      anchorPriceUsd: 55000,
    });
    expect(earlyBear.targetLeverage).toBe(1.0);
    expect(earlyBear.rebalance.action).toBe('REPAY_FULL');
  });

  it('splits BTC weekly buy dynamically toward 67% Cold Storage / 33% Net Aave WBTC', () => {
    const balanced = computeBtcBuySplit({
      buyUsd: 300,
      btcPriceUsd: 100000,
      coldStorageBtc: 0.67,
      netAaveBtc: 0.33,
    });
    expect(balanced.coldUsd).toBeCloseTo(201, 0);
    expect(balanced.aaveWbtcUsd).toBeCloseTo(99, 0);

    const overweightAave = computeBtcBuySplit({
      buyUsd: 500,
      btcPriceUsd: 100000,
      coldStorageBtc: 0.5,
      netAaveBtc: 0.5,
    });
    expect(overweightAave.coldUsd).toBe(500);
    expect(overweightAave.aaveWbtcUsd).toBe(0);

    const overweightCold = computeBtcBuySplit({
      buyUsd: 500,
      btcPriceUsd: 100000,
      coldStorageBtc: 0.9,
      netAaveBtc: 0.1,
    });
    expect(overweightCold.coldUsd).toBe(0);
    expect(overweightCold.aaveWbtcUsd).toBe(500);
  });
});
