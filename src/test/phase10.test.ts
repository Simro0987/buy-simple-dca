import { describe, expect, it } from 'vitest';
import { evaluateSemafor, temperatureBar } from '@/lib/phase10/semafor';
import { CMD, buildAutopilotCommand, depegGuard, formatAutopilotMessage, updateQuarantine } from '@/lib/phase10/autopilot';
import { auditLeverage, buildExportBundle, exportBundleToCsv, isExportableKey, stressTest } from '@/lib/phase10/journalAudit';
import { moatProxy } from '@/lib/phase10/analysis';

const base = { symbol: 'X', priceUsd: 100, wacbUsd: 100, sBtc: 40 };

describe('Phase 10 — thesis semaphore', () => {
  it('healthy position is green with 0/100', () => {
    const r = evaluateSemafor({ ...base, priceUsd: 90, entryPriceUsd: 95 });
    expect(r.level).toBe('GREEN');
    expect(r.bar).toBe('░░░░░░░░░░ 0/100');
  });
  it('price above kupuj pod and negative MoS → yellow', () => {
    const r = evaluateSemafor({ ...base, entryPriceUsd: 90, mosPct: -5 });
    expect(r.temperature).toBe(Math.round(Math.min(30, 1.5 * (100 / 90 - 1) * 100) + 15));
    expect(r.level).toBe('YELLOW');
  });
  it('deep drawdown + deteriorating fundamentals → red (broken thesis)', () => {
    const r = evaluateSemafor({ ...base, priceUsd: 60, revenueYoYPct: -15, fcfTtmUsd: -1 });
    expect(r.level).toBe('RED');
    expect(r.broken).toBe(true);
    expect(r.labelSk).toBe('kľúčový predpoklad sa zmenil');
  });
  it('depeg → 100 and red', () => {
    const r = evaluateSemafor({ ...base, depeg: true });
    expect(r.temperature).toBe(100);
    expect(r.emoji).toBe('🔴');
  });
  it('temperature bar format', () => {
    expect(temperatureBar(40)).toBe('████░░░░░░ 40/100');
  });
  it('missing data never invents heat', () => {
    expect(evaluateSemafor({ symbol: 'Y', priceUsd: null, wacbUsd: null, sBtc: 50 }).temperature).toBe(0);
  });
});

describe('Phase 10 — 7:00 Autopilot format + depeg guard', () => {
  const now = Date.parse('2026-12-14T06:00:00Z');
  it('normal day', () => {
    const r = buildAutopilotCommand({ nowMs: now, peg: { usdcUsd: 1, usdsUsd: 0.9998, susdsUsd: 1.12 } });
    expect(r.command).toBe('🟢 ROZKAZ: ŽIADNA AKCIA.');
  });
  it('opportunity → buy command', () => {
    const r = buildAutopilotCommand({ nowMs: now, peg: { usdcUsd: 1 }, opportunities: [{ symbol: 'GOOGx', score: 20 }], ranking: ['BTC', 'ETH'] });
    expect(r.command).toBe(CMD.BUY);
    expect(r.detailsSk.join(' ')).toContain('GOOGx');
  });
  it('depeg below $0.992 → VETO and redirect to #2', () => {
    expect(depegGuard({ usdcUsd: 0.991 }).depeg).toBe(true);
    expect(depegGuard({ usdcUsd: 0.992 }).depeg).toBe(false);
    expect(depegGuard({ susdsUsd: 1.11, susdsPrevUsd: 1.12 }).depeg).toBe(true);
    const r = buildAutopilotCommand({ nowMs: now, peg: { usdcUsd: 0.98 }, ranking: ['sUSDS', 'BTC', 'ETH'], opportunities: [{ symbol: 'BTC', score: 1 }] });
    expect(r.command).toBe('🔴 VETO / AKCIA');
    expect(r.redirected).toBe(true);
    expect(r.buyTarget).toBe('BTC');
  });
  it('broken thesis: 48h quarantine before sell', () => {
    const first = buildAutopilotCommand({ nowMs: now, brokenTheses: ['ABC'] });
    expect(first.command).toBe(CMD.NONE);
    expect(first.quarantined[0].symbol).toBe('ABC');
    const later = buildAutopilotCommand({ nowMs: now + 47 * 3600000, brokenTheses: ['ABC'], quarantinePrev: first.quarantine });
    expect(later.sellAllowed).toEqual([]);
    const after = buildAutopilotCommand({ nowMs: now + 48 * 3600000, brokenTheses: ['ABC'], quarantinePrev: first.quarantine });
    expect(after.sellAllowed).toEqual(['ABC']);
    expect(after.command).toBe(CMD.VETO);
    // thesis recovers → removed from quarantine
    expect(updateQuarantine(first.quarantine, [], now).state).toEqual({});
  });
  it('message format', () => {
    const r = buildAutopilotCommand({ nowMs: now, sBtc: 33.3 });
    const m = formatAutopilotMessage(r, '2026-12-14T06:00:00Z');
    expect(m.split('\n')[0]).toBe('7:00 Autopilot · 2026-12-14');
    expect(m).toContain('🟢 ROZKAZ: ŽIADNA AKCIA.');
  });
});

describe('Phase 10 — leverage audit', () => {
  it('computes net benefit after interest and costs', () => {
    const r = auditLeverage({ key: 'WBTC', collateralQty: 1, debtUsd: 30000, priceUsd: 60000, wacbUsd: 50000, borrowApyPct: 5, daysOpen: 365, executions: 4 });
    // cost 50k, equity 20k; interest 1500; costs 0.2
    expect(r.ok).toBe(true);
    expect(r.interestUsd).toBe(1500);
    expect(r.leveragedPnlUsd).toBeCloseTo(60000 - 30000 - 20000 - 1500 - 0.2, 1);
    expect(r.spotEquivalentPnlUsd).toBeCloseTo(4000, 1);
    expect(r.netBenefitUsd).toBeCloseTo(r.leveragedPnlUsd! - r.spotEquivalentPnlUsd!, 1);
  });
  it('n/a when inputs are missing', () => {
    expect(auditLeverage({ key: 'WBTC', collateralQty: 1, debtUsd: 10, priceUsd: 5, wacbUsd: null, borrowApyPct: 5, daysOpen: 1, executions: 1 }).ok).toBe(false);
    expect(auditLeverage({ key: 'WBTC', collateralQty: 0, debtUsd: 0, priceUsd: 5, wacbUsd: 1, borrowApyPct: 5, daysOpen: 1, executions: 1 }).noteSk).toContain('Bez');
  });
});

describe('Phase 10 — stress test', () => {
  it('applies BTC −40 / ETH −48 / SOL −55 and flags Auto-Repay', () => {
    const r = stressTest({
      netWorthUsd: 100000,
      holdings: [{ asset: 'BTC', usd: 50000 }, { asset: 'ETH', usd: 10000 }, { asset: 'SOL', usd: 10000 }],
      boxes: [{ key: 'WBTC', collateralQty: 1, collateralUsd: 60000, debtUsd: 30000, ltPct: 78, repayTriggerPct: 150, repayTargetPct: 250, automationAvailable: true }],
    });
    expect(r.netWorthAfterUsd).toBeCloseTo(100000 - 20000 - 4800 - 5500, 0);
    expect(r.boxes[0].shockedRatioPct).toBeCloseTo(120, 1);
    expect(r.boxes[0].repayFires).toBe(true);
    expect(r.lineSk).toContain('Auto-Repay ÁNO');
    expect(r.lineSk).toContain('čistý majetok');
  });
  it('no positions → says so', () => {
    const r = stressTest({ netWorthUsd: 1000, holdings: [], boxes: [] });
    expect(r.lineSk).toContain('žiadna DeFi pozícia');
  });
});

describe('Phase 10 — export JSON/CSV', () => {
  const store = new Map<string, string>([
    ['phase10_thesis_v1', JSON.stringify({ BTC: { whyHold: 'zlato, "digitálne"', changeMind: 'x' } })],
    ['phase9_exec_settings', '{"dryRun":true}'],
    ['phase9_exec_keys', 'ENCRYPTED_SECRET'],
    ['btc_cycle_advisor_v1:pin_hash', '1234'],
    ['safe-global-wallet-session-v1', '{}'],
  ]);
  const storage = { get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null, getItem: (k: string) => store.get(k) ?? null };
  it('includes theses and settings, never keys/PIN/session', () => {
    const b = buildExportBundle(storage, { transactions: [{ id: 1, tx_type: 'BUY', asset_symbol: 'BTC', quantity: 0.1, note: 'a,b' }], wacb: [{ symbol: 'BTC', quantity: 0.1, avgCostUsd: 50000 }] });
    const json = JSON.stringify(b);
    expect(json).toContain('digitálne');
    expect(json).toContain('phase9_exec_settings');
    expect(json).not.toContain('ENCRYPTED_SECRET');
    expect(json).not.toContain('pin_hash');
    expect(isExportableKey('phase9_exec_keys')).toBe(false);
    const csv = exportBundleToCsv(b);
    expect(csv).toContain('# transactions');
    expect(csv).toContain('"a,b"');
    expect(csv).toContain('# wacb');
    expect(csv).toContain('"# theses"'.slice(1, -1));
    expect(csv).toContain('"# settings"'.slice(1, -1));
    expect(csv).not.toContain('ENCRYPTED_SECRET');
  });
});

describe('Phase 10 — moat proxy', () => {
  it('n/a with too little history', () => {
    expect(moatProxy({ roeAnnual: [{ end: '2025', value: 0.3 }] } as never).status).toBe('NA');
  });
});
