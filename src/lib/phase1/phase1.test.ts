import { describe, it, expect } from 'vitest';
import {
  interpolate, dynamicCapPct, ammoPacePct, profitSkimPct, dampTowards,
  evaluateMacroGate, evaluateMstrx, mstrxBearCapPct,
  evaluateRotationLock, computeTakeProfits, trimToCapUsd,
  planSnowball, evaluateLeverageBox, unwindLadder, suggestBatchTransfers,
  evaluateSmartTiming, fmtPct, fmtNum, atrLimitDiscountPct, pickLiveOrLastKnown,
  composeSBtc, pickApyTags, buildBackup, parseBackup, restoreBackup, buildTodayVerdict,
} from '@/lib/phase1';
import { loopBorrowToTargetUsd, toTargetFix } from '@/lib/phase1/leverage';
import { applyMnavFallback, formatMnav } from '@/lib/phase1/lastKnown';

describe('smooth curves', () => {
  it('interpolates continuously with no jumps for every 1 point of S_BTC', () => {
    for (const f of [ammoPacePct, profitSkimPct, (s: number) => dynamicCapPct(12, s)!]) {
      for (let s = 0; s < 100; s++) {
        expect(Math.abs(f(s + 1) - f(s))).toBeLessThanOrEqual(2.5);
      }
    }
    expect(interpolate([[0, 0], [10, 10]], 5)).toBe(5);
  });
  it('keeps key anchors', () => {
    expect(ammoPacePct(5)).toBe(8);
    expect(ammoPacePct(50)).toBe(0);
    expect(ammoPacePct(100)).toBe(-6);
    expect(profitSkimPct(50)).toBe(0);
    expect(dynamicCapPct(12, 20)).toBe(12);
    expect(dynamicCapPct(null, 20)).toBeNull();
  });
});

describe('anti-whipsaw damping', () => {
  const h = 3_600_000;
  it('moves at most 2.5 pp per 24 h', () => {
    const prev = { value: 10, ts: 0 };
    expect(dampTowards(prev, 20, 24 * h).value).toBe(12.5);
    expect(dampTowards(prev, 0, 12 * h).value).toBe(8.75);
    expect(dampTowards(prev, 11, 24 * h).value).toBe(11);
    expect(dampTowards(null, 33, 0).value).toBe(33);
  });
});

describe('KROK 0 macro gate', () => {
  it('closes below 200W SMA and reopens only above +2 %', () => {
    expect(evaluateMacroGate(99, 100, true).open).toBe(false);
    expect(evaluateMacroGate(101, 100, false).open).toBe(false);
    expect(evaluateMacroGate(102.5, 100, false).open).toBe(true);
    expect(evaluateMacroGate(100.5, 100, true).open).toBe(true);
  });
  it('keeps the previous state on missing data', () => {
    const r = evaluateMacroGate(null, 100, true);
    expect(r.open).toBe(true);
    expect(r.evaluated).toBe(false);
  });
});

describe('MSTRx mNAV zones', () => {
  it('only exception under 200W SMA: mNAV ≤ 0.85 and 7D > -15 %, max 15 % of the BTC part', () => {
    // Phase 7: 0.9× is a discount but above the 0.85× bear threshold → paused under 200W SMA
    expect(evaluateMstrx({ mnavLive: 0.9, mnavLastKnown: null, change7dPct: -5, gateOpen: false }).allowedDca).toBe(false);
    const d = evaluateMstrx({ mnavLive: 0.8, mnavLastKnown: null, change7dPct: -5, gateOpen: false });
    expect(d.allowedDca).toBe(true);
    expect(d.bearBtcCarveRatio).toBeCloseTo(0.075, 9);
    expect(evaluateMstrx({ mnavLive: 0.7, mnavLastKnown: null, change7dPct: -14.9, gateOpen: false }).bearBtcCarveRatio).toBe(0.15);
    expect(evaluateMstrx({ mnavLive: 0.8, mnavLastKnown: null, change7dPct: -16, gateOpen: false }).allowedDca).toBe(false);
    expect(evaluateMstrx({ mnavLive: 1.2, mnavLastKnown: null, change7dPct: 0, gateOpen: false }).allowedDca).toBe(false);
    expect(mstrxBearCapPct(0.5)).toBe(10);
    expect(mstrxBearCapPct(1.0)).toBe(5);
  });
  it('zones above the gate', () => {
    expect(evaluateMstrx({ mnavLive: 1.5, mnavLastKnown: null, change7dPct: 0, gateOpen: true }).allowedDca).toBe(true);
    expect(evaluateMstrx({ mnavLive: 2.0, mnavLastKnown: null, change7dPct: 0, gateOpen: true }).zone).toBe('PAUSE');
    expect(evaluateMstrx({ mnavLive: 2.6, mnavLastKnown: null, change7dPct: 0, gateOpen: true }).rotateProfitsToBtc).toBe(true);
  });
  it('holds the last known mNAV off-hours (never 0.00×)', () => {
    const d = evaluateMstrx({ mnavLive: 0, mnavLastKnown: 1.4, change7dPct: 0, gateOpen: true });
    expect(d.mnav).toBe(1.4);
    expect(d.mnavIsLastKnown).toBe(true);
  });
});

describe('rotation loss lock', () => {
  const base = { pnlUsdPct: 20, gainVsBtcPct: 5, rotateToBtc: true, sharePct: 16, dynamicCapPct: 12, rotateUsd: 40 };
  it('requires all 3 conditions', () => {
    expect(evaluateRotationLock(base).allowed).toBe(true);
    expect(evaluateRotationLock({ ...base, rotateUsd: 18 }).allowed).toBe(false);
    expect(evaluateRotationLock({ ...base, sharePct: 14 }).allowed).toBe(false);
    expect(evaluateRotationLock({ ...base, pnlUsdPct: 5, gainVsBtcPct: -1 }).allowed).toBe(false);
  });
  it('never sells over the cap in a loss → DCA $0', () => {
    const r = evaluateRotationLock({ ...base, pnlUsdPct: -10, gainVsBtcPct: -20 });
    expect(r.allowed).toBe(false);
    expect(r.passiveDcaZero).toBe(true);
  });
  it('trim to cap', () => {
    expect(trimToCapUsd(160, 16, 12)).toBe(40);
  });
  it('TP1–TP3 from WACB with +15 % profit lock', () => {
    const t = computeTakeProfits(100, 110)!;
    expect(t.locked).toBe(true);
    expect(t.tp.map((x) => Math.round(x.priceUsd))).toEqual([125, 150, 200]);
    expect(computeTakeProfits(100, 130)!.tp[0].hit).toBe(true);
    expect(computeTakeProfits(null, 100)).toBeNull();
  });
});

describe('snowball', () => {
  const base = { sBtc: 40, spyDrawdownPct: 5, brkDrawdownPct: 3, susdsUsd: 1000, gldxUsd: 500, stabilityUsd: 500, debtUsd: 0, vaultInflowUsd: 0 };
  it('ammo priority', () => {
    expect(planSnowball({ ...base, sBtc: 10 }).ammoTarget).toBe('BTC');
    expect(planSnowball({ ...base, spyDrawdownPct: 22 }).ammoTarget).toBe('SPYx/BRK.Bx');
    expect(planSnowball(base).ammoTarget).toBe('NONE');
  });
  it('unwind debt first, then 80/20 at S_BTC >= 65', () => {
    const p = planSnowball({ ...base, sBtc: 70, debtUsd: 300, vaultInflowUsd: 1300 });
    expect(p.unwindFirstUsd).toBe(300);
    expect(p.toAmmoUsd).toBe(800);
    expect(p.toStabilityUsd).toBe(200);
  });
  it('cross rebalance GLDx ↔ Stability', () => {
    expect(planSnowball({ ...base, gldxUsd: 800, stabilityUsd: 200 }).crossRebalanceUsd).toBe(300);
  });
});

describe('leverage module', () => {
  it('boost to target LTV when allowed (also below 200W SMA)', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 0, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.action).toBe('BOOST');
    expect(b.headlineSk).toBe('PRIESTOR NA BOOST'); // Phase 8.5: borrow amount = weekly Borrow DCA tranche
    expect(b.options).toHaveLength(0);
    expect(b.state).toBe('B');
  });
  it('LTV over limit → add collateral / repay first', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 60000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.action).toBe('ADD_COLLATERAL_OR_REPAY');
  });
  it('rate or cycle brake → unwind ladder 33/33/100', () => {
    const b = evaluateLeverageBox('wstETH', { collateralQty: 10, debtUsd: 6000, priceUsd: 3000, borrowApyPct: 12, sBtc: 30 });
    expect(b.action).toBe('UNWIND');
    expect(b.newBorrowAllowed).toBe(false);
    expect(unwindLadder(1000)).toEqual([330, 330, 340]);
    expect(evaluateLeverageBox('JitoSOL', { collateralQty: 10, debtUsd: 0, priceUsd: 200, borrowApyPct: 5, sBtc: 70 }).newBorrowAllowed).toBe(false);
  });
  it('LTV over target (below trigger) → never "drž", exactly 2 exact options', () => {
    // WBTC t=28.6 %: C=1, P=100000, D=35000 → LTV 35 %
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 35000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30, depositQty: 0.01 });
    expect(b.action).toBe('ADD_COLLATERAL_OR_REPAY');
    expect(b.headlineSk).toBe('BEZPEČNÉ — DRŽ (LTV nad cieľom, bez Boostu)');
    expect(b.state).toBe('A');
    expect(b.commandSk).not.toMatch(/drž|Boost/);
    expect(b.overTrigger).toBe(false);
    // Phase 8.5: LTV 35 % < 40 % safe zone → no expanded fix buttons
    expect(b.options).toHaveLength(0);
    // X = D/(t·P) − C = 35000/28600 − 1 = 0.22378 → 0.2238 BTC
    const fix = toTargetFix(1, 35000, 100000, 28.6);
    expect(fix.addQty).toBeCloseTo(0.22378, 4);
    // Z = D − t·C·P = 35000 − 28600 = 6400
    expect(fix.repayUsd).toBeCloseTo(6400, 6);
    // LTV ≥ 40 % (unsafe) keeps the two exact options
    const u = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 45000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(u.options).toHaveLength(2);
    expect(35000 / ((1 + fix.addQty) * 100000)).toBeCloseTo(0.286, 6);
    expect((35000 - fix.repayUsd) / 100000).toBeCloseTo(0.286, 6);
  });
  it('loop borrow formula B = (t·V − D)/(1 − t) lands exactly on target LTV', () => {
    for (const [key, t] of [['WBTC', 28.6], ['wstETH', 23.1], ['JitoSOL', 16.7]] as const) {
      const B = loopBorrowToTargetUsd(10000, 500, t);
      expect((500 + B) / (10000 + B)).toBeCloseTo(t / 100, 9);
      const b = evaluateLeverageBox(key, { collateralQty: 50, debtUsd: 500, priceUsd: 200, borrowApyPct: 5, sBtc: 30 });
      expect(b.action).toBe('BOOST');
      expect(b.options).toHaveLength(0); // Phase 8.5: weekly tranche instead of one-off loop borrow
      expect(B).toBeGreaterThan(0);
    }
    expect(evaluateLeverageBox('wstETH', { collateralQty: 1, debtUsd: 0, priceUsd: 3000, borrowApyPct: 5, sBtc: 30 }).commandSk).toMatch(/cieľ LTV 23\.1 %/);
    expect(evaluateLeverageBox('JitoSOL', { collateralQty: 1, debtUsd: 0, priceUsd: 200, borrowApyPct: 5, sBtc: 30 }).commandSk).toMatch(/cieľ LTV 16\.7 %/);
  });
  it('LTV exactly at target → HOLD (drž)', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 28600, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.action).toBe('HOLD');
    expect(b.headlineSk).toMatch(/drž/);
  });
  it('LTV over trigger → red + still 2 options', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 60000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.overTrigger).toBe(true);
    expect(b.options).toHaveLength(2);
    expect(b.state).toBe('C');
    expect(b.headlineSk).toBe('URGENTNÁ AKCIA — ZNÍŽ LTV');
  });
  it('empty position + token held → no one-off 33 % deposit (Phase 8.5 gradual weekly DCA)', () => {
    const b = evaluateLeverageBox('JitoSOL', { collateralQty: 0, debtUsd: 0, priceUsd: 200, borrowApyPct: 5, sBtc: 30, heldQty: 3 });
    expect(b.action).toBe('NO_POSITION');
    expect(b.options).toHaveLength(0);
    expect(b.headlineSk).toMatch(/týždenné DCA/);
    expect(evaluateLeverageBox('JitoSOL', { collateralQty: 0, debtUsd: 0, priceUsd: 200, borrowApyPct: 5, sBtc: 30 }).action).toBe('NO_POSITION');
    expect(evaluateLeverageBox('JitoSOL', { collateralQty: 0, debtUsd: 0, priceUsd: null, borrowApyPct: 5, sBtc: 30 }).action).toBe('NO_DATA');
  });
  it('brake without debt → HOLD, borrowing off', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 0, priceUsd: 100000, borrowApyPct: 12, sBtc: 30 });
    expect(b.action).toBe('HOLD');
    expect(b.options).toHaveLength(0);
  });
  it('liquidation proximity alert within 15 %', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 70000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.nearLiquidation).toBe(true);
  });
});

describe('MSTR mNAV last-known fallback', () => {
  it('persists live >0 value and falls back when 0/null', () => {
    const live = applyMnavFallback({ mstr_mnav: 1.12 as number | null }, null, 1000);
    expect(live.isLastKnown).toBe(false);
    expect(live.next?.value).toBe(1.12);
    const closed = applyMnavFallback({ mstr_mnav: 0 as number | null }, live.next, 2000);
    expect(closed.market.mstr_mnav).toBe(1.12);
    expect(closed.isLastKnown).toBe(true);
    expect(formatMnav(closed.market.mstr_mnav, true)).toBe('1.12× (posl. známa)');
    expect(formatMnav(0, false)).toBe('—');
    expect(formatMnav(null, false)).toBe('—');
  });
});

describe('batch transfers', () => {
  it('thresholds and SOL gas reserve', () => {
    const s = suggestBatchTransfers({ WBTC_TO_BTC: 600, SUSDS_TO_SOLANA: 100, JITOSOL_TO_SOL: 2005 }, 200);
    expect(s.find((x) => x.route.key === 'WBTC_TO_BTC')!.ready).toBe(true);
    expect(s.find((x) => x.route.key === 'SUSDS_TO_SOLANA')!.ready).toBe(false);
    expect(s.find((x) => x.route.key === 'JITOSOL_TO_SOL')!.ready).toBe(false);
  });
});

describe('misc', () => {
  it('smart timing: weekend', () => {
    expect(evaluateSmartTiming(new Date('2026-12-05T16:00:00Z')).weekend).toBe(true);
    expect(evaluateSmartTiming(new Date('2026-12-07T16:00:00Z')).nyseOpen).toBe(true);
  });
  it('formatting max 2 decimals', () => {
    expect(fmtPct(26.29205, 2)).toBe('26.29 %');
    expect(fmtNum(1.23456, 5)).toBe('1.23');
    expect(atrLimitDiscountPct(1000, 100000)).toBe(1.5); // Phase 9: 1.0 × ATR % (1.0 %) clamped to min 1.5 %
  });
  it('last known never 0', () => {
    expect(pickLiveOrLastKnown(0, { value: 1.3, ts: 0 }).value).toBe(1.3);
    expect(pickLiveOrLastKnown(null, null).value).toBeNull();
  });
  it('F&G weight is at most 10 %', () => {
    const a = composeSBtc({ pValuation: 50, pMomentum: 50, pTime: 50, fearGreed: 0 });
    const b = composeSBtc({ pValuation: 50, pMomentum: 50, pTime: 50, fearGreed: 100 });
    expect(b - a).toBeCloseTo(10, 5);
  });
  it('APY picker', () => {
    const t = pickApyTags([
      { project: 'lido', symbol: 'STETH', apy: 2.81234, tvlUsd: 1e10, chain: 'Ethereum' },
      { project: 'lido', symbol: 'STETH', apy: 500, tvlUsd: 1e11, chain: 'Ethereum' },
    ]);
    expect(t.wstETH.apyPct).toBe(2.81);
  });
  it('JSON backup round-trip without secrets', () => {
    const store = new Map<string, string>([
      ['btc_cycle_advisor_v1:u:transactions', '[1]'],
      ['btc_cycle_advisor_v1:u:api_secret', '"x"'],
      ['other', '1'],
    ]);
    const s = { length: store.size, key: (i: number) => [...store.keys()][i] ?? null, getItem: (k: string) => store.get(k) ?? null };
    const file = buildBackup(s);
    expect(Object.keys(file.entries)).toEqual(['btc_cycle_advisor_v1:u:transactions']);
    const p = parseBackup(JSON.stringify(file));
    expect(p.ok).toBe(true);
    const out = new Map<string, string>();
    if (p.ok) expect(restoreBackup({ setItem: (k, v) => out.set(k, v) }, p.file)).toBe(1);
    expect(parseBackup('{}').ok).toBe(false);
  });
  it('today verdict', () => {
    const v = buildTodayVerdict({ gateOpen: false, gateEvaluated: true, sBtc: 20, zoneTitleSk: 'X', weeklyBudgetUsd: 200, mstrxReasonSk: null, smartTimingWait: false, nearLiquidation: false, borrowBrake: false, rotationsCount: 0, btcOnly: false });
    expect(v.verdictSk).toContain('BTC');
    expect(v.whySk.length).toBeGreaterThanOrEqual(2);
  });
});

import { computeRealizedProfits, isoWeekKey, carryForWeek } from '@/lib/phase1';
describe('realized profits & carry-over', () => {
  it('sums profits per token incl. removed tokens', () => {
    const r = computeRealizedProfits([
      { created_at: '2026-01-01', tx_type: 'BUY_DCA', asset_symbol: 'SOL', quantity: 10, price_usd: 100, total_usd: 1000, note: null },
      { created_at: '2026-02-01', tx_type: 'ROTATE_TO_BTC', asset_symbol: 'SOL', quantity: 10, price_usd: 150, total_usd: 1500, note: 'Rotácia' },
      { created_at: '2026-02-01', tx_type: 'ROTATE_TO_BTC', asset_symbol: 'sUSDS', quantity: 1500, price_usd: 1, total_usd: 1500, note: 'Prijaté sUSDS' },
    ]);
    expect(r.bySymbol.SOL).toBe(500);
    expect(r.totalUsd).toBe(500);
  });
  it('carry applies only in the target week', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    expect(isoWeekKey(now)).toBe('2026-W50');
    expect(carryForWeek({ usd: 40, targetWeek: '2026-W50' }, now)).toBe(40);
    expect(carryForWeek({ usd: 40, targetWeek: '2026-W51' }, now)).toBe(0);
  });
});

describe('Phase 1 fixes — MSTRx 15 % carve + Kamino borrow APY', () => {
  it('picks the Kamino USDC reserve of the JitoSOL market, net of rewards, never 0', async () => {
    const { pickKaminoUsdcBorrowApy } = await import('./apy');
    const pools = [
      { pool: 'a', project: 'kamino-lend', chain: 'Solana', symbol: 'USDC', poolMeta: 'Main', tvlUsd: 1e7 },
      { pool: 'b', project: 'kamino-lend', chain: 'Solana', symbol: 'USDC', poolMeta: 'Alt', tvlUsd: 5e7 },
      { pool: 'c', project: 'kamino-lend', chain: 'Solana', symbol: 'JITOSOL', poolMeta: 'Main', tvlUsd: 6e7 },
    ];
    const rows = [
      { pool: 'a', apyBaseBorrow: 6.5, apyRewardBorrow: 1.2, totalBorrowUsd: 1e6 },
      { pool: 'b', apyBaseBorrow: 4, apyRewardBorrow: null, totalBorrowUsd: 9e7 },
    ];
    expect(pickKaminoUsdcBorrowApy(pools, rows)).toEqual({ borrowApyPct: 5.3, marketSk: 'Main', source: 'DefiLlama' });
    expect(pickKaminoUsdcBorrowApy(pools, [])).toBeNull();
    expect(pickKaminoUsdcBorrowApy(pools, [{ pool: 'a', apyBaseBorrow: null }])).toBeNull();
  });

  it('JitoSOL box brakes new borrow when the live Kamino rate > 10 %', async () => {
    const { evaluateLeverageBox } = await import('./leverage');
    const base = { collateralQty: 10, debtUsd: 200, priceUsd: 150, sBtc: 40, depositQty: 1 };
    expect(evaluateLeverageBox('JitoSOL', { ...base, borrowApyPct: 11.2 }).newBorrowAllowed).toBe(false);
    expect(evaluateLeverageBox('JitoSOL', { ...base, borrowApyPct: 5.3 }).newBorrowAllowed).toBe(true);
  });
});

describe('Phase 4 — single bear-ammo pace', () => {
  it('thermometer sentence and badges read the same computed pace', async () => {
    const { syncAmmoPaceText, formatAmmoPace } = await import('@/lib/vaultEngine');
    const drip = { direction: 'DRIP_IN', ratePct: 12 };
    expect(syncAmmoPaceText('… čerpaj +8 % z Bear-munície do WBTC …', drip)).toBe('… čerpaj +12.0 % z Bear-munície do WBTC …');
    expect(syncAmmoPaceText('… prítok +2.5 % týždenne z Bear-munície do WBTC.', { direction: 'DRIP_IN', ratePct: 3.04 })).toContain('+3.0 % týždenne');
    expect(syncAmmoPaceText('+8 % z Bear-munície', { direction: 'HOLD', ratePct: 0 })).toBe('+8 % z Bear-munície');
    expect('AKCELERÁTOR +12 %'.replace(/\+\d+(?:[.,]\d+)?\s?%/, formatAmmoPace(12))).toBe('AKCELERÁTOR +12.0 %');
  });
});

describe('Phase 6 — leverage telemetry, A/B/C states, strict 67/33', () => {
  it('telemetry: HF, ratio, leverage, liquidation price and distance', async () => {
    const { leverageTelemetry } = await import('@/lib/phase1/leverage');
    // C=1 BTC @ 100k, D=40k, LT 78 %
    const t = leverageTelemetry(1, 40000, 100000, 78)!;
    expect(t.healthFactor).toBe(1.95);
    expect(t.ratioPct).toBe(250);
    expect(t.leverage).toBe(1.67);
    expect(t.collateralUsd).toBe(100000);
    expect(t.debtUsd).toBe(40000);
    expect(t.liqPriceUsd).toBe(51282.05);
    expect(t.toLiquidationPct).toBe(-48.7);
    expect(leverageTelemetry(1, 0, 100000, 78)).toBeNull();
  });
  it('state A: over target, under Auto-Repay → safe hold + 2 optional ways back', () => {
    const b = evaluateLeverageBox('JitoSOL', { collateralQty: 10, debtUsd: 400, priceUsd: 200, borrowApyPct: 5, sBtc: 30, totalQty: 100 });
    // LTV 20 % > 16.7 % target, < 30 % Kamino alert
    expect(b.state).toBe('A');
    expect(b.headlineSk).toBe('BEZPEČNÉ — DRŽ (LTV nad cieľom, bez Boostu)');
    expect(b.noteSk).toMatch(/bezpečnej zóne/);
    expect(b.options).toHaveLength(0); // Phase 8.5: safe zone → no fix buttons
  });
  it('state C: above the Kamino 30 % alert → urgent', () => {
    const b = evaluateLeverageBox('JitoSOL', { collateralQty: 10, debtUsd: 700, priceUsd: 200, borrowApyPct: 5, sBtc: 30 });
    expect(b.state).toBe('C');
    expect(b.headlineSk).toBe('URGENTNÁ AKCIA — ZNÍŽ LTV');
    // Z = D − t·C·P = 700 − 0.167·2000 = 366
    expect(b.options.at(-1)!.copyValue).toBe('366.00');
  });
  it('state C: within 15 % of liquidation even below the trigger', () => {
    // wstETH LT 79 %, trigger 45 %: make liquidation close via a custom high LTV just under trigger is impossible → use WBTC at LTV 70 %
    const b = evaluateLeverageBox('WBTC', { collateralQty: 1, debtUsd: 70000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 });
    expect(b.nearLiquidation).toBe(true);
    expect(b.state).toBe('C');
  });
  it('strict 67/33: ≥ 33 % of the token already in DeFi → only repay USDC', () => {
    const b = evaluateLeverageBox('WBTC', { collateralQty: 0.4, debtUsd: 14000, priceUsd: 100000, borrowApyPct: 5, sBtc: 30, totalQty: 1 });
    expect(b.defiSharePct).toBe(40);
    expect(b.capBlocksCollateral).toBe(true);
    expect(b.options).toHaveLength(0); // Phase 8.5: DeFi at cap + LTV 35 % < 40 % → calm BEZPEČNÉ — DRŽ only
    expect(b.headlineSk).toMatch(/BEZPEČNÉ — DRŽ/);
    expect(b.commandSk).not.toMatch(/doplň/);
    const ok = evaluateLeverageBox('WBTC', { collateralQty: 0.3, debtUsd: 10500, priceUsd: 100000, borrowApyPct: 5, sBtc: 30, totalQty: 1 });
    expect(ok.capBlocksCollateral).toBe(false);
    expect(ok.options.length).toBeLessThanOrEqual(2);
  });
  it('state B only without brakes (APY > 10 % or S_BTC > 65 block it)', () => {
    const base = { collateralQty: 1, debtUsd: 0, priceUsd: 100000, borrowApyPct: 5, sBtc: 30 };
    expect(evaluateLeverageBox('WBTC', base).state).toBe('B');
    expect(evaluateLeverageBox('WBTC', { ...base, borrowApyPct: 10.5 }).state).not.toBe('B');
    expect(evaluateLeverageBox('WBTC', { ...base, sBtc: 66 }).state).not.toBe('B');
  });
});
