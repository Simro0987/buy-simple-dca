import { describe, expect, it } from 'vitest';
import { allocateWithMinBuy, splitDepositCents, txAllowed } from './budget';
import { apyFactor, automationChanged, borrowTrancheFactor, collateralDcaShare, planBorrowDca, planCollateralDca, recommendAutomation } from './leverageDca';
import { buildBoxDcaView } from './leverageView';
import { nuplBandSk, nuplFromMvrv } from './nupl';
import { buildRwaWatchRows, inBuyZone } from './rwaWatch';
import { evaluateLeverageBox } from '@/lib/phase1/leverage';
import { buildTodayVerdict } from '@/lib/phase1/today';
import type { RwaToken } from '@/lib/phase8/rwaEngine';

const sum = (a: Array<{ usd: number }>) => Math.round(a.reduce((s, x) => s + x.usd, 0) * 100) / 100;

describe('Phase 8.5 — unified budget + min buy', () => {
  it('crypto + RWA + Trezor = deposit to the cent for many splits', () => {
    for (const dep of [200, 199.99, 57.31, 1000.01]) {
      for (const s of [
        { crypto: 0.9, rwaStocks: 0.1, rwaToBtc: 0, trezor: 0 },
        { crypto: 0.8, rwaStocks: 0.2, rwaToBtc: 0, trezor: 0 },
        { crypto: 0.333, rwaStocks: 0.333, rwaToBtc: 0.001, trezor: 0.333 },
        { crypto: 0, rwaStocks: 0.5, rwaToBtc: 0, trezor: 0.5 },
      ]) {
        const b = splitDepositCents(dep, s);
        expect(Math.round((b.cryptoUsd + b.rwaUsd + b.trezorUsd) * 100)).toBe(Math.round(dep * 100));
      }
    }
    expect(splitDepositCents(200, { crypto: 0.9, rwaStocks: 0.1, rwaToBtc: 0, trezor: 0 }).cryptoUsd).toBe(180);
  });
  it('min $20 / cost ≤ 0.5 %', () => {
    expect(txAllowed(20)).toBe(true);
    expect(txAllowed(19.99)).toBe(false);
    expect(txAllowed(6.5)).toBe(false);
  });
  it('engine budget too small to split (e.g. $20) → whole amount to #1', () => {
    const r = allocateWithMinBuy(20, [{ symbol: 'A', weightUsd: 5 }, { symbol: 'B', weightUsd: 4 }, { symbol: 'C', weightUsd: 3 }]);
    expect(r).toEqual([{ symbol: 'A', usd: 20 }]);
  });
  it('larger budgets: no piece below $20, sum preserved', () => {
    const r = allocateWithMinBuy(180, [{ symbol: 'BTC', weightUsd: 100 }, { symbol: 'SOL', weightUsd: 50 }, { symbol: 'HYPE', weightUsd: 7 }, { symbol: 'UNI', weightUsd: 3 }]);
    expect(r.every((x) => x.usd >= 20)).toBe(true);
    expect(sum(r)).toBe(180);
    expect(r[0].symbol).toBe('BTC');
  });
});

describe('Phase 8.5 — headline uses crypto engine budget', () => {
  it('Kúp BTC za $180 when crypto budget is 180 of 200', () => {
    const v = buildTodayVerdict({ gateOpen: false, gateEvaluated: true, sBtc: 1.6, zoneTitleSk: 'x', weeklyBudgetUsd: 200, cryptoBudgetUsd: 180, mstrxReasonSk: null, smartTimingWait: false, nearLiquidation: false, borrowBrake: false, rotationsCount: 0, btcOnly: false });
    expect(v.verdictSk).toContain('$180');
  });
});

describe('Phase 8.5 — leverage DCA formulas', () => {
  it('collateral share clamp((50 − S)/50, 0, 1)', () => {
    expect(collateralDcaShare(0)).toBe(1);
    expect(collateralDcaShare(25)).toBe(0.5);
    expect(collateralDcaShare(50)).toBe(0);
    expect(collateralDcaShare(80)).toBe(0);
  });
  it('apyFactor 1.0 ≤ 4 %, 0.0 ≥ 8 %, linear between; tranche factor', () => {
    expect(apyFactor(3)).toBe(1);
    expect(apyFactor(6)).toBeCloseTo(0.5, 9);
    expect(apyFactor(8)).toBe(0);
    expect(apyFactor(null)).toBeNull();
    expect(borrowTrancheFactor(0, 3)).toBeCloseTo(0.35, 9);
    expect(borrowTrancheFactor(22.5, 6)).toBeCloseTo(0.35 * 0.5 * 0.5, 9);
    expect(borrowTrancheFactor(45, 3)).toBe(0);
  });
  it('collateral DCA only below 33 % DeFi share; JitoSOL keeps 0.05 gas reserve', () => {
    const p = planCollateralDca({ key: 'WBTC', sBtc: 25, weeklyBuyQty: 0.01, heldQty: 1, collateralQty: 0.1, priceUsd: 100000 });
    expect(p!.qty).toBeCloseTo(0.005, 6);
    expect(planCollateralDca({ key: 'WBTC', sBtc: 25, weeklyBuyQty: 0.01, heldQty: 0.1, collateralQty: 0.5, priceUsd: 100000 })).toBeNull();
    const j = planCollateralDca({ key: 'JitoSOL', sBtc: 0, weeklyBuyQty: 0, heldQty: 0.08, collateralQty: 0, priceUsd: 200 });
    expect(j!.qty).toBeLessThanOrEqual(0.03 + 1e-9);
  });
  it('borrow tranche shown only if ≥ $50 and LTV below target after new collateral', () => {
    const big = planBorrowDca({ sBtc: 10, borrowApyPct: 3, collateralQty: 1, newCollateralQty: 0, debtUsd: 0, priceUsd: 100000, targetLtvPct: 28.6, healthFactor: null });
    expect(big!.freeCapacityUsd).toBeCloseTo(28600, 6);
    expect(big!.show).toBe(true);
    const small = planBorrowDca({ sBtc: 10, borrowApyPct: 3, collateralQty: 0.01, newCollateralQty: 0, debtUsd: 0, priceUsd: 10000, targetLtvPct: 28.6, healthFactor: null });
    expect(small!.show).toBe(false);
    expect(planBorrowDca({ sBtc: 10, borrowApyPct: 3, collateralQty: 1, newCollateralQty: 0, debtUsd: 30000, priceUsd: 100000, targetLtvPct: 28.6, healthFactor: 2.6 })).toBeNull();
  });
  it('automation: < $500 note; WBTC ratios rounded to 5 %; offsets; boost off when S ≥ 55 or APY ≥ 8', () => {
    const r0 = recommendAutomation({ key: 'WBTC', sBtc: 0, borrowApyPct: 4, collateralUsd: 1000 });
    expect([r0.repayTriggerPct, r0.repayTargetPct, r0.boostTargetPct, r0.boostTriggerPct]).toEqual([180, 250, 350, 450]);
    const r1 = recommendAutomation({ key: 'wstETH', sBtc: 60, borrowApyPct: 4, collateralUsd: 1000 });
    expect([r1.repayTriggerPct, r1.repayTargetPct]).toEqual([250, 330]);
    expect(r1.boostOn).toBe(false);
    const r2 = recommendAutomation({ key: 'JitoSOL', sBtc: 30, borrowApyPct: 9, collateralUsd: 1000 });
    expect(r2.repayTriggerPct % 5).toBe(0);
    expect(r2.boostOn).toBe(false);
    expect(recommendAutomation({ key: 'WBTC', sBtc: 10, borrowApyPct: 4, collateralUsd: 499 }).available).toBe(false);
    const base = { repayTriggerPct: 180, repayTargetPct: 250, boostOn: true, boostTargetPct: 350, boostTriggerPct: 450 };
    expect(automationChanged(base, { ...r0, repayTriggerPct: 200 })).toBe(false);
    expect(automationChanged(base, { ...r0, repayTriggerPct: 205 })).toBe(true);
    expect(automationChanged(base, { ...r0, boostOn: false })).toBe(true);
  });
  it('safe zone hides fix buttons; WBTC box uses live on-chain Aave LT / HF / liq price', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 35000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.options).toHaveLength(0);
    const v = buildBoxDcaView({
      key: 'WBTC', box: b, sBtc: 30, borrowApyPct: 5, weeklyBuyQty: 0, heldOutsideQty: 2, collateralQty: 1, debtUsd: 35000, priceUsd: 100000, unitSk: 'WBTC',
      aave: { liquidationThresholdPct: 82, healthFactor: 2.34, ltvPct: 35, liqPriceUsd: 42683, multi: false, accountDropPct: -57.3 },
    });
    expect(v.ltPct).toBe(82);
    expect(v.hf).toBe(2.34);
    expect(v.liqPriceUsd).toBe(42683);
    expect(v.safe).toBe(true);
  });
});

describe('Phase 8.5 — NUPL', () => {
  it('NUPL = 1 − 1/MVRV with bands', () => {
    expect(nuplFromMvrv(2)).toBeCloseTo(0.5, 9);
    expect(nuplFromMvrv(null)).toBeNull();
    expect(nuplFromMvrv(0)).toBeNull();
    expect(nuplBandSk(-0.1)).toBe('Kapitulácia');
    expect(nuplBandSk(0.1)).toBe('Nádej/Strach');
    expect(nuplBandSk(0.3)).toBe('Optimizmus');
    expect(nuplBandSk(0.6)).toBe('Viera');
    expect(nuplBandSk(0.8)).toBe('Eufória');
  });
});

const tok = (o: Partial<RwaToken>): RwaToken => ({
  symbol: 'AMZNx', name: 'Amazon xStock', underlying: 'AMZN', yahoo: 'AMZN', assetClass: 'TOKENIZED_STOCK', region: 'US', dividends: 'AUTO_DRIP',
  deployments: { SOLANA: 'mint' }, solanaMint: 'mint', evmPool: null, solanaLiquidityUsd: 500_000, solanaVolume24hUsd: 100_000, solanaDex: 'raydium',
  priceUsd: 255.08, fundamentals: { source: 'SEC', epsTtm: 12.37, roePct: 22, epsGrowth5yPct: 28 }, security: null, ...o,
});

describe('Phase 8.5 — watchlist = RWA engine, v zóne only if price ≤ kupuj pod', () => {
  it('AMZNx above its limit is not "v zóne"; below is', () => {
    const rows = buildRwaWatchRows([tok({})], { AMZNx: 255.08 }, null);
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.entryPriceUsd).not.toBeNull();
    expect(r.priceUsd!).toBeGreaterThan(r.entryPriceUsd!);
    expect(r.inZone).toBe(false);
    const low = buildRwaWatchRows([tok({})], { AMZNx: r.entryPriceUsd! - 1 }, null)[0];
    expect(low.inZone).toBe(true);
    expect(inBuyZone(246.78, 246.78)).toBe(true);
    expect(inBuyZone(246.79, 246.78)).toBe(false);
  });
});
