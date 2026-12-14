import { describe, expect, it, beforeEach } from 'vitest';
import { dryPowderFraction, evaluateTpLock, planDryPowder, planTakeProfit, planTrezorInflow, trezorRatio, type MacroFeedFile } from './trezor';
import { atrLimitDepth } from './atrLimit';
import { splitDepositCents, allocateWithMinBuy } from '@/lib/phase85/budget';
import { listAdapters, registerAdapter, unregisterAdapter, getAdapter } from '@/lib/execution/registry';
import { deeplinksForToken, resolveDeepLink } from '@/lib/execution/deeplinks';
import { ARBITRUM_TOKENS, SOLANA_TOKENS, isWhitelistedAddress, isWhitelistedToken, resolveOrderToken } from '@/lib/execution/tokens';
import { assertHyperliquidSpotAsset, assertLighterSpotMarket, checkOrderGuards, SpotOnlyError } from '@/lib/execution/guards';
import { buildHlSpotOrderAction, hlActionHash, simulateBuy } from '@/lib/execution/hyperliquidSpot';
import { hyperliquidAdapter } from '@/lib/execution/adapters/hyperliquid.adapter';
import { lighterAdapter } from '@/lib/execution/adapters/lighter.adapter';
import { templateAdapter } from '@/lib/execution/adapters/_template.adapter';
import { decryptSecret, encryptSecret, saveSecret, unlockVault, lockVault, getSessionSecret, deleteSecret } from '@/lib/execution/keyVault';
import { readExecSettings, DEFAULT_MAX_ORDER_USD } from '@/lib/execution/settings';
import { planSweeps } from '@/lib/execution/sweep';

const series = (value: number, ago: number, sma50 = ago) => ({ value, value1mAgo: ago, change1m: value - ago, change1mPct: ((value - ago) / ago) * 100, sma50, asOf: '2026-12-11' });
const feed = (u: [number, number], d: [number, number], v: number, dsma?: number): MacroFeedFile => ({ source: 'test', generatedAt: '', us10y: series(...u), dxy: series(d[0], d[1], dsma ?? d[1]), vix: series(v, v), spx: series(7000, 7000) });

describe('Phase 9 — Trezor ratio', () => {
  it('high rates + strong dollar → sUSDS up to 75–80 %', () => {
    const r = trezorRatio(feed([5.2, 4.9], [106, 102], 14));
    expect(r.susdsPct).toBeGreaterThanOrEqual(75);
    expect(r.susdsPct).toBeLessThanOrEqual(80);
    expect(r.susdsPct + r.goldPct).toBe(100);
  });
  it('falling rates + weak dollar + high VIX → gold up to 50–60 %', () => {
    const r = trezorRatio(feed([3.2, 3.7], [99, 103], 35));
    expect(r.goldPct).toBeGreaterThanOrEqual(50);
    expect(r.goldPct).toBeLessThanOrEqual(60);
  });
  it('is smooth (small input change → small ratio change) and falls back without data', () => {
    const a = trezorRatio(feed([4.5, 4.5], [103, 103], 20)).susdsPct;
    const b = trezorRatio(feed([4.52, 4.5], [103, 103], 20)).susdsPct;
    expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    expect(trezorRatio(null).source).toBe('fallback-80-20');
  });
  it('new inflow routed to target; old positions not rebalanced under 10 pp deviation', () => {
    const r = { ...trezorRatio(null), susdsPct: 70, goldPct: 30 };
    const p = planTrezorInflow(100, { susdsUsd: 650, goldUsd: 350 }, r);
    expect(p.toSusdsUsd + p.toGoldUsd).toBeCloseTo(100, 2);
    expect(p.rebalanceOld).toBe(false);
    expect(p.toSusdsUsd).toBeGreaterThan(70);
    const q = planTrezorInflow(100, { susdsUsd: 300, goldUsd: 700 }, r);
    expect(q.rebalanceOld).toBe(true);
  });
});

describe('Phase 9 — Dry Powder', () => {
  it('fraction 5 % at S 20 → 10 % at S 0, 0 above 20', () => {
    expect(dryPowderFraction(20)).toBe(0);
    expect(dryPowderFraction(25)).toBe(0);
    expect(dryPowderFraction(0)).toBeCloseTo(0.1, 10);
    expect(dryPowderFraction(10)).toBeCloseTo(0.075, 10);
  });
  it('draws from free Trezor, sUSDS first, respects reserve and $20 minimum', () => {
    const p = planDryPowder({ sBtc: 10, susdsUsd: 3000, goldUsd: 1000, emergencyReserveUsd: 1000 });
    expect(p.active).toBe(true);
    expect(p.drawUsd).toBeCloseTo(3000 * 0.075, 2);
    expect(p.fromGoldUsd).toBe(0);
    expect(planDryPowder({ sBtc: 10, susdsUsd: 900, goldUsd: 0, emergencyReserveUsd: 1000 }).active).toBe(false);
    expect(planDryPowder({ sBtc: 19, susdsUsd: 1200, goldUsd: 0, emergencyReserveUsd: 1000 }).active).toBe(false); // 5.25 % of 200 = 10.5 < 20
    const g = planDryPowder({ sBtc: 0, susdsUsd: 1000, goldUsd: 5000, emergencyReserveUsd: 500 });
    expect(g.fromSusdsUsd).toBeCloseTo(500, 2);
    expect(g.fromGoldUsd).toBeGreaterThan(0);
  });
  it('budget-sum invariant extended with dry powder', () => {
    const dp = planDryPowder({ sBtc: 5, susdsUsd: 4000, goldUsd: 0, emergencyReserveUsd: 1000 });
    const budget = 200 + dp.drawUsd;
    const eb = splitDepositCents(budget, { crypto: 0.9, rwaStocks: 0.1, rwaToBtc: 0, trezor: 0 });
    const crypto = allocateWithMinBuy(eb.cryptoUsd, [{ symbol: 'BTC', weightUsd: 3 }, { symbol: 'SOL', weightUsd: 1 }]).reduce((s, x) => s + x.usd, 0);
    expect(crypto + eb.rwaUsd + eb.trezorUsd).toBeCloseTo(200 + dp.drawUsd, 2);
  });
});

describe('Phase 9 — Take-Profit lock', () => {
  it('blocked if S ≤ 65 OR PnL < 15 % OR amount < $20', () => {
    expect(evaluateTpLock({ sBtc: 65, wacbUsd: 100, priceUsd: 130, withdrawUsd: 50 }).allowed).toBe(false);
    expect(evaluateTpLock({ sBtc: 70, wacbUsd: 100, priceUsd: 114, withdrawUsd: 50 }).allowed).toBe(false);
    expect(evaluateTpLock({ sBtc: 70, wacbUsd: 100, priceUsd: 130, withdrawUsd: 19.99 }).allowed).toBe(false);
    expect(evaluateTpLock({ sBtc: 70, wacbUsd: null, priceUsd: 130, withdrawUsd: 50 }).allowed).toBe(false);
    expect(evaluateTpLock({ sBtc: 70, wacbUsd: 100, priceUsd: 115, withdrawUsd: 20 }).allowed).toBe(true);
  });
  it('routing: alt profits → WBTC (Arbitrum), BTC profits → Trezor by macro ratio', () => {
    const ratio = { ...trezorRatio(null), susdsPct: 70, goldPct: 30 };
    const plan = planTakeProfit(75, [
      { symbol: 'SOL', isBtc: false, isAlt: true, quantity: 1, priceUsd: 150, wacbUsd: 100, proposedUsd: 40 },
      { symbol: 'BTC', isBtc: true, isAlt: false, quantity: 1, priceUsd: 120000, wacbUsd: 90000, proposedUsd: 100 },
      { symbol: 'LINK', isBtc: false, isAlt: true, quantity: 1, priceUsd: 105, wacbUsd: 100, proposedUsd: 40 },
    ], ratio);
    expect(plan.orders.find((o) => o.symbol === 'SOL')?.legs[0].symbol).toBe('WBTC');
    const btc = plan.orders.find((o) => o.symbol === 'BTC')!;
    expect(btc.legs.map((l) => l.symbol)).toEqual(['sUSDS', 'zlato']);
    expect(btc.legs[0].usd + btc.legs[1].usd).toBeCloseTo(100, 2);
    expect(plan.blocked.map((b) => b.symbol)).toEqual(['LINK']);
  });
});

describe('Phase 9 — ATR 7D limits', () => {
  it('depth = ATR %, deeper for higher ATR, clamped 1.5–15 %', () => {
    const low = atrLimitDepth(100, 3)!;
    const high = atrLimitDepth(100, 8)!;
    expect(low.depthPct).toBe(3);
    expect(high.depthPct).toBe(8);
    expect(high.limitPriceUsd).toBeLessThan(low.limitPriceUsd);
    expect(atrLimitDepth(100, 0.5)!.depthPct).toBe(1.5);
    expect(atrLimitDepth(100, 30)!.depthPct).toBe(15);
    expect(atrLimitDepth(100, null)).toBeNull();
    expect(high.limitPriceUsd).toBe(92);
  });
});

describe('Phase 9 — execution registry, deep links, whitelist', () => {
  it('registry lists deep links + Hyperliquid + Lighter; future adapter = one registration line', () => {
    const ids = listAdapters().map((a) => a.id);
    for (const id of ['cowswap', '1inch', 'matcha', 'openocean-arbitrum', 'jumper-arbitrum', 'jupiter', 'openocean-solana', 'raydium', 'jumper-solana', 'hyperliquid', 'lighter']) expect(ids).toContain(id);
    registerAdapter({ ...templateAdapter, id: 'arcus-test' });
    expect(getAdapter('arcus-test')?.name).toBe('Template Exchange');
    expect(() => registerAdapter({ ...templateAdapter, id: 'arcus-test' })).toThrow();
    unregisterAdapter('arcus-test');
  });
  it('deep links filtered by token network — never Solana DEX for Arbitrum token or vice versa', () => {
    const all = listAdapters();
    const arb = deeplinksForToken(all, ARBITRUM_TOKENS.WBTC).map((p) => p.id);
    expect(arb.sort()).toEqual(['1inch', 'cowswap', 'jumper-arbitrum', 'matcha', 'openocean-arbitrum']);
    const sol = deeplinksForToken(all, SOLANA_TOKENS.JitoSOL).map((p) => p.id);
    expect(sol.sort()).toEqual(['jumper-solana', 'jupiter', 'openocean-solana', 'raydium']);
    // Raydium: Solana crypto pairs only (no xStocks)
    expect(deeplinksForToken(all, SOLANA_TOKENS.GLDx).map((p) => p.id)).not.toContain('raydium');
    // wrong-network request → no URL
    expect(getAdapter('jupiter')!.buildDeepLink({ token: ARBITRUM_TOKENS.WBTC, kind: 'MARKET', amountUsd: 50 }).url).toBeNull();
    expect(getAdapter('cowswap')!.buildDeepLink({ token: SOLANA_TOKENS.SOL, kind: 'MARKET', amountUsd: 50 }).url).toBeNull();
  });
  it('7D limit on a market-only DEX → "Len Market", limit kept on default (CoW / Jupiter)', () => {
    const r = resolveDeepLink(listAdapters(), 'matcha', { token: ARBITRUM_TOKENS.LINK, kind: 'LIMIT_7D', amountUsd: 30 })!;
    expect(r.marketOnlyTag).toBe(true);
    expect(r.limitFallback?.provider.id).toBe('cowswap');
    expect(r.limitFallback?.link.url).toContain('/limit/');
    const s = resolveDeepLink(listAdapters(), 'raydium', { token: SOLANA_TOKENS.SOL, kind: 'LIMIT_7D', amountUsd: 30 })!;
    expect(s.limitFallback?.provider.id).toBe('jupiter');
    const c = resolveDeepLink(listAdapters(), 'cowswap', { token: ARBITRUM_TOKENS.LINK, kind: 'LIMIT_7D', amountUsd: 30 })!;
    expect(c.marketOnlyTag).toBe(false);
  });
  it('address whitelist', () => {
    expect(isWhitelistedAddress('ARBITRUM', '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f')).toBe(true);
    expect(isWhitelistedAddress('SOLANA', ARBITRUM_TOKENS.WBTC.address)).toBe(false);
    expect(isWhitelistedAddress('ARBITRUM', SOLANA_TOKENS.SOL.address)).toBe(false);
    expect(isWhitelistedToken({ ...ARBITRUM_TOKENS.WBTC, address: '0x0000000000000000000000000000000000000001' })).toBe(false);
    expect(getAdapter('cowswap')!.buildDeepLink({ token: { ...ARBITRUM_TOKENS.WBTC, address: '0x0000000000000000000000000000000000000001' }, kind: 'MARKET', amountUsd: 20 }).url).toBeNull();
    expect(resolveOrderToken('BTC', 'ARBITRUM')?.symbol).toBe('WBTC');
    expect(resolveOrderToken('SPYx', 'SOLANA')?.rwa).toBe(true);
  });
});

describe('Phase 9 — SPOT ONLY guard, cap, dry-run', () => {
  it('Hyperliquid: only spot asset ids (10000 + index)', () => {
    expect(() => assertHyperliquidSpotAsset(10107)).not.toThrow();
    expect(() => assertHyperliquidSpotAsset(0)).toThrow(SpotOnlyError);
    expect(() => assertHyperliquidSpotAsset(5)).toThrow(SpotOnlyError);
    expect(() => buildHlSpotOrderAction({ assetId: 3, isBuy: true, price: '1', size: '1', tif: 'Gtc' })).toThrow(SpotOnlyError);
    expect(buildHlSpotOrderAction({ assetId: 10142, isBuy: true, price: '1', size: '1', tif: 'Ioc' }).orders[0].a).toBe(10142);
    expect(hlActionHash({ type: 'order' }, 1)).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it('Lighter: spot markets only (id ≥ 2048, type spot)', () => {
    expect(() => assertLighterSpotMarket(2048, 'spot')).not.toThrow();
    expect(() => assertLighterSpotMarket(0, 'perp')).toThrow(SpotOnlyError);
    expect(() => assertLighterSpotMarket(2050, 'perp')).toThrow(SpotOnlyError);
  });
  it('max order cap, confirmation, 1 % impact stop', () => {
    const ctx = { dryRun: true, maxOrderUsd: 500 };
    const base = { kind: 'MARKET' as const, pair: 'UBTC/USDC', allowedPairs: ['UBTC/USDC'], priceImpactPct: 0.1, confirmed: true };
    expect(checkOrderGuards({ ...base, amountUsd: 500 }, ctx).ok).toBe(true);
    expect(checkOrderGuards({ ...base, amountUsd: 500.01 }, ctx).ok).toBe(false);
    expect(checkOrderGuards({ ...base, amountUsd: 50, confirmed: false }, ctx).ok).toBe(false);
    expect(checkOrderGuards({ ...base, amountUsd: 50, priceImpactPct: 1.2 }, ctx).ok).toBe(false);
    expect(checkOrderGuards({ ...base, amountUsd: 50, pair: 'BTC-PERP' }, ctx).ok).toBe(false);
  });
  it('defaults: Dry-Run ON, max $500', () => {
    localStorage.removeItem('phase9_exec_settings_v1');
    const s = readExecSettings();
    expect(s.dryRun).toBe(true);
    expect(s.maxOrderUsd).toBe(DEFAULT_MAX_ORDER_USD);
    expect(s.defaultDex).toEqual({ ARBITRUM: 'cowswap', SOLANA: 'jupiter' });
  });
  it('book simulation impact', () => {
    const sim = simulateBuy({ bids: [{ px: 99, sz: 10 }], asks: [{ px: 101, sz: 1 }, { px: 103, sz: 10 }] }, 150)!;
    expect(sim.mid).toBe(100);
    expect(sim.impactPct).toBeGreaterThan(1);
  });
});

describe('Phase 9 — API adapters with mocks (no network, no real trade)', () => {
  const meta = {
    tokens: [
      { name: 'USDC', index: 0, szDecimals: 8 },
      { name: 'UBTC', index: 197, szDecimals: 5 },
    ],
    universe: [{ name: '@142', index: 142, tokens: [197, 0] }],
  };
  const book = { levels: [[{ px: '99900', sz: '5' }], [{ px: '100100', sz: '5' }]] };
  let exchangeCalls = 0;
  const mockFetch = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/info')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify(body.type === 'spotMeta' ? meta : book), { status: 200 });
    }
    if (u.endsWith('/exchange')) {
      exchangeCalls++;
      return new Response(JSON.stringify({ status: 'ok', response: { type: 'order', data: { statuses: [{ filled: { totalSz: '0.001', avgPx: '100100', oid: 777 } }] } } }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    exchangeCalls = 0;
    globalThis.fetch = mockFetch;
  });

  it('Hyperliquid dry-run never posts to /exchange; cap enforced; real path posts spot order', async () => {
    const btc = resolveOrderToken('BTC', 'ARBITRUM')!;
    const dry = await hyperliquidAdapter.executeSpotOrder!({ token: btc, kind: 'MARKET', amountUsd: 100, confirmed: true }, { dryRun: true, maxOrderUsd: 500 });
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.pair).toBe('UBTC/USDC');
    expect(exchangeCalls).toBe(0);
    const cap = await hyperliquidAdapter.executeSpotOrder!({ token: btc, kind: 'MARKET', amountUsd: 600, confirmed: true }, { dryRun: true, maxOrderUsd: 500 });
    expect(cap.ok).toBe(false);
    const nokey = await hyperliquidAdapter.executeSpotOrder!({ token: btc, kind: 'MARKET', amountUsd: 100, confirmed: true }, { dryRun: false, maxOrderUsd: 500 });
    expect(nokey.ok).toBe(false);
    expect(exchangeCalls).toBe(0);
    // test-only throwaway key (never funded)
    await saveSecret('hyperliquid_agent_key', '0x' + '11'.repeat(32), '1234');
    const real = await hyperliquidAdapter.executeSpotOrder!({ token: btc, kind: 'MARKET', amountUsd: 100, confirmed: true }, { dryRun: false, maxOrderUsd: 500 });
    expect(real.ok).toBe(true);
    expect(real.orderId).toBe('777');
    expect(exchangeCalls).toBe(1);
    deleteSecret('hyperliquid_agent_key');
  });

  it('Lighter dry-run simulates; real execution is guarded off (no WASM signer), nothing faked', async () => {
    const lighterFetch = (async (url: string) => {
      const u = String(url);
      if (u.includes('orderBooks')) return new Response(JSON.stringify({ order_books: [{ symbol: 'ETH/USDC', market_id: 2048, market_type: 'spot', supported_size_decimals: 4, supported_price_decimals: 2, last_trade_price: '3000' }, { symbol: 'ETH', market_id: 0, market_type: 'perp' }] }), { status: 200 });
      if (u.includes('orderBookOrders')) return new Response(JSON.stringify({ bids: [{ price: '2999', remaining_base_amount: '5' }], asks: [{ price: '3001', remaining_base_amount: '5' }] }), { status: 200 });
      throw new Error('unexpected ' + u);
    }) as unknown as typeof fetch;
    globalThis.fetch = lighterFetch;
    const t = ARBITRUM_TOKENS.wstETH;
    const dry = await lighterAdapter.executeSpotOrder!({ token: t, kind: 'MARKET', amountUsd: 50, confirmed: true }, { dryRun: true, maxOrderUsd: 500 });
    expect(dry.ok).toBe(true);
    expect(dry.pair).toBe('ETH/USDC');
    const real = await lighterAdapter.executeSpotOrder!({ token: t, kind: 'MARKET', amountUsd: 50, confirmed: true }, { dryRun: false, maxOrderUsd: 500 });
    expect(real.ok).toBe(false);
    expect(real.errorSk).toContain('WASM');
    const cap = await lighterAdapter.executeSpotOrder!({ token: t, kind: 'MARKET', amountUsd: 900, confirmed: true }, { dryRun: true, maxOrderUsd: 500 });
    expect(cap.ok).toBe(false);
  });
});

describe('Phase 9 — encrypted key vault', () => {
  it('AES-GCM + PBKDF2 round-trip, wrong PIN fails, ciphertext only in storage', async () => {
    const blob = await encryptSecret('secret-abc', 'pin1234');
    expect(blob.ct).not.toContain('secret');
    expect(await decryptSecret(blob, 'pin1234')).toBe('secret-abc');
    await expect(decryptSecret(blob, 'wrong')).rejects.toBeTruthy();
    localStorage.clear();
    await saveSecret('k1', 'my-trade-only-key', 'pin1234');
    expect(localStorage.getItem('phase9_exec_keys_v1')).not.toContain('my-trade-only-key');
    lockVault();
    expect(getSessionSecret('k1')).toBeNull();
    expect(await unlockVault('nope')).toBe(false);
    expect(await unlockVault('pin1234')).toBe(true);
    expect(getSessionSecret('k1')).toBe('my-trade-only-key');
  });
});

describe('Phase 9 — sweep notice', () => {
  it('≥ $500 single token → notice with target', () => {
    const n = planSweeps([
      { exchange: 'Hyperliquid', token: 'UBTC', qty: 0.01, priceUsd: 100000 },
      { exchange: 'Lighter', token: 'ETH', qty: 0.1, priceUsd: 3000 },
    ]);
    expect(n).toHaveLength(1);
    expect(n[0].textSk).toContain('PRESUN NA COLD');
    expect(n[0].targetNetwork).toBe('Bitcoin Cold Wallet');
  });
});
