import { describe, it, expect } from 'vitest';
import { rsiWilder, weeklyPivotS1 } from './technicals';
import { mvrvTone, pickMvrv } from './mvrv';
import { altExitCapFactor, lossLockBadge, planProfitDrip, profitDripPct, LOSS_LOCK_BADGE_SK } from './profitDrip';
import { evaluateBuyTimer, BUY_TIMER_HEADLINES_SK, type BuyTimerInput } from './buyTimer';
import { fmtSmallPriceUsd } from '@/lib/phase1/format';
import { mnavMultiplier } from '@/lib/mstrFundamentals';
import { mnavZone } from '@/lib/phase1/macroGate';
import { formatMnav } from '@/lib/phase1/lastKnown';

describe('Phase 6 — UI/data fixes', () => {
  it('small prices in decimal form, never scientific notation', () => {
    expect(fmtSmallPriceUsd(9.86e-7)).toBe('$0.00000099');
    expect(fmtSmallPriceUsd(0.0234)).toBe('$0.0234');
    expect(fmtSmallPriceUsd(0.5)).toBe('$0.5');
    expect(fmtSmallPriceUsd(0)).toBe('—');
    for (const v of [1e-9, 3.3e-8, 0.00012]) expect(fmtSmallPriceUsd(v)).not.toMatch(/e/i);
  });
  it('mNAV 0 / null is never a discount and renders "—"', () => {
    expect(formatMnav(0, false)).toBe('—');
    expect(formatMnav(null, false)).toBe('—');
    expect(mnavZone(0)).toBe('UNKNOWN');
    expect(mnavMultiplier(0)).toBe(0);
    expect(mnavMultiplier(Number.NaN)).toBe(0);
    expect(mnavMultiplier(0.9)).toBe(1.5);
  });
});

describe('Phase 6 — technicals', () => {
  it('RSI: all-up → 100, all-down → 0, flat → 50, too short → null', () => {
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    expect(rsiWilder(up)).toBe(100);
    expect(rsiWilder(up.slice().reverse())).toBe(0);
    expect(rsiWilder(Array(20).fill(5))).toBe(50);
    expect(rsiWilder([1, 2, 3])).toBeNull();
    const zig = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 2 : -1) + i * 0.1);
    const r = rsiWilder(zig)!;
    expect(r).toBeGreaterThan(50);
    expect(r).toBeLessThan(80);
  });
  it('weekly pivot S1 = 2·P − H over the last 7 completed days', () => {
    const c = Array.from({ length: 9 }, (_, i) => ({ high: 110 + i, low: 90 + i, close: 100 + i }));
    // completed window = idx 1..7: H=117, L=91, C=107 → P=105 → S1=93
    expect(weeklyPivotS1(c)).toBe(93);
    expect(weeklyPivotS1(c.slice(0, 5))).toBeNull();
  });
});

describe('Phase 6 — MVRV pill', () => {
  it('live on-chain realized price; last-known fallback; never the 200W SMA; "—" when unknown', () => {
    const live = pickMvrv(90000, 50000, 'ONCHAIN', null, 1);
    expect(live).toMatchObject({ value: 1.8, isLastKnown: false });
    const fb = pickMvrv(110000, 48000, 'FALLBACK_200WSMA', live.next, 2);
    expect(fb).toMatchObject({ value: 2.2, isLastKnown: true });
    expect(pickMvrv(110000, 48000, 'FALLBACK_200WSMA', null, 3).value).toBeNull();
    expect(pickMvrv(null, 50000, 'ONCHAIN', null, 3).value).toBeNull();
  });
  it('tones: < 1 green, 1–2.5 neutral, > 2.5 hot', () => {
    expect([mvrvTone(0.99), mvrvTone(1), mvrvTone(2.5), mvrvTone(2.51)]).toEqual(['GREEN', 'NEUTRAL', 'NEUTRAL', 'HOT']);
  });
});

describe('Phase 6 — smooth profit drip + alt exit + loss lock', () => {
  it('0 % at S_BTC 62 → 15 %/week at 85+, continuous in 0.1 % steps (Phase 7)', () => {
    expect(profitDripPct(60)).toBe(0);
    expect(profitDripPct(62)).toBe(0);
    expect(profitDripPct(73.5)).toBe(7.5);
    expect(profitDripPct(85)).toBe(15);
    expect(profitDripPct(99)).toBe(15);
    for (let s = 62; s < 85; s += 0.5) expect(Math.abs(profitDripPct(s + 0.5) - profitDripPct(s))).toBeLessThanOrEqual(0.41);
  });
  it('alt caps glide 100 % at S_BTC 70 → 0 % at 88 (no step, Phase 7)', () => {
    expect(altExitCapFactor(65)).toBe(1);
    expect(altExitCapFactor(70)).toBe(1);
    expect(altExitCapFactor(79)).toBeCloseTo(0.5, 9);
    expect(altExitCapFactor(88)).toBe(0);
    for (let s = 70; s < 88; s += 0.5) expect(altExitCapFactor(s) - altExitCapFactor(s + 0.5)).toBeLessThanOrEqual(0.03);
  });
  it('plan: unwind DeFi first, then 80/20 vault by targets; losers never sold', () => {
    const p = planProfitDrip({
      sBtc: 90,
      alts: [
        { symbol: 'SOL', category: 'SATELLITE', quantity: 10, valueUsd: 2000, avgCostUsd: 100 }, // +100 %, surplus 1000
        { symbol: 'HYPE', category: 'HIGH_BETA', quantity: 10, valueUsd: 105, avgCostUsd: 10 }, // +5 % → not eligible
        { symbol: 'NEAR', category: 'HIGH_BETA', quantity: 10, valueUsd: 50, avgCostUsd: 10 }, // −50 % → loss lock
        { symbol: 'BTC', category: 'CORE', quantity: 1, valueUsd: 100000, avgCostUsd: 50000 }, // Core never dripped here
      ],
      defiDebtUsd: 100,
      vaultTargets: [{ symbol: 'sUSDS', targetPct: 50 }, { symbol: 'GLDx', targetPct: 30 }, { symbol: 'SPYx', targetPct: 13 }, { symbol: 'BRK.Bx', targetPct: 7 }],
    });
    expect(p.totalUsd).toBe(150);
    expect(p.unwindUsd).toBe(100);
    expect(p.toVault).toEqual([{ symbol: 'sUSDS', usd: 25 }, { symbol: 'GLDx', usd: 15 }, { symbol: 'SPYx', usd: 6.5 }, { symbol: 'BRK.Bx', usd: 3.5 }]);
    expect(p.sources.map((s) => s.symbol)).toEqual(['SOL']);
    expect(p.lossLocked).toEqual([{ symbol: 'NEAR', pnlPct: -50 }]);
    expect(planProfitDrip({ sBtc: 60, alts: [], defiDebtUsd: 0, vaultTargets: [] }).active).toBe(false);
  });
  it('loss lock badge only late in cycle, alts in loss', () => {
    expect(lossLockBadge(80, 'HIGH_BETA', -3)).toBe(LOSS_LOCK_BADGE_SK);
    expect(lossLockBadge(68, 'HIGH_BETA', -3)).toBeNull();
    expect(lossLockBadge(80, 'CORE', -3)).toBeNull();
    expect(lossLockBadge(80, 'SATELLITE', 4)).toBeNull();
  });
});

describe('Phase 6 — dynamic buy timer', () => {
  const base: BuyTimerInput = { sBtc: 40, rsi14d: 50, change7dPct: 1, priceUsd: 100000, s1SupportUsd: 92000, nyseOpen: true, hasStockOrders: false, isMonday: true };
  it('4 states', () => {
    expect(evaluateBuyTimer(base).headlineSk).toBe(BUY_TIMER_HEADLINES_SK.MONDAY_OK);
    expect(evaluateBuyTimer({ ...base, change7dPct: -12, isMonday: false }).state).toBe('BUY_NOW');
    expect(evaluateBuyTimer({ ...base, priceUsd: 92500 }).state).toBe('BUY_NOW'); // +0.5 % above S1
    expect(evaluateBuyTimer({ ...base, rsi14d: 74 }).state).toBe('DELAY');
    expect(evaluateBuyTimer({ ...base, hasStockOrders: true, nyseOpen: false }).state).toBe('DELAY');
    expect(evaluateBuyTimer({ ...base, sBtc: 70.1, change7dPct: -20 }).state).toBe('PAUSE');
    expect(evaluateBuyTimer({ ...base, sBtc: 71 }).reasonsSk[0]).toMatch(/sUSDS/);
  });
  it('continuous scores and graceful missing data', () => {
    const a = evaluateBuyTimer({ ...base, change7dPct: -6.9 }).buyNowScore;
    const b = evaluateBuyTimer({ ...base, change7dPct: -7.1 }).buyNowScore;
    expect(Math.abs(a - b)).toBeLessThan(0.05);
    const none = evaluateBuyTimer({ ...base, rsi14d: null, change7dPct: null, s1SupportUsd: null });
    expect(none.state).toBe('MONDAY_OK');
    expect(none.reasonsSk[1]).toMatch(/nedostupné/);
  });
});
