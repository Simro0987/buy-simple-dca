import { describe, it, expect } from 'vitest';
import {
  parseGoPlus,
  parseRugCheck,
  valueCandidate,
  reconcileWatchlist,
  planPromotions,
  autoSyncNewPositions,
  suggestRemovals,
  finalizeRemovals,
  type DiscoveryCandidate,
  type Evaluated,
  type WatchItem,
  type DynamicPosition,
  type SecurityReport,
} from '../discoveryEngine';
import { rankRoutes, gasGuard, nativeGasNote, chooseNetwork, registerNetwork, getNetwork, type RouteQuote } from '../curatorEngine';
import { parseCow, parseHyperliquidBook, parseJupiter, parseKyber, parseLifi } from '../curatorQuotes';
import { aggregateOwnerEarnings } from '../discoverySources';

const cand = (o: Partial<DiscoveryCandidate> = {}): DiscoveryCandidate => ({
  id: 'ARBITRUM:0xabc',
  symbol: 'GOOD',
  name: 'Good',
  assetClass: 'CRYPTO',
  network: 'ARBITRUM',
  address: '0xabc',
  priceUsd: 10,
  marketCapUsd: 500e6,
  fdvUsd: 550e6,
  liquidityUsd: 2e6,
  volume24hUsd: 5e6,
  ownerEarningsUsd: 50e6,
  earningsGrowthPct: 5,
  trendValueUsd: null,
  athChangePct: -60,
  change30dPct: -5,
  change1yPct: 10,
  source: 'test',
  ...o,
});
const PASS: SecurityReport = { status: 'PASS', flags: [], source: 'GoPlus', liquidityUsd: 2e6 };
const ev = (c: DiscoveryCandidate, sec = PASS): Evaluated => ({ c, v: valueCandidate(c), sec });

describe('discoveryEngine — security', () => {
  it('GoPlus blocks honeypots, high tax and suspicious contracts; sums DEX liquidity', () => {
    expect(parseGoPlus({ is_honeypot: '1' }).status).toBe('FAIL');
    expect(parseGoPlus({ buy_tax: '0.1', sell_tax: '0' }).flags[0]).toMatch(/Vysoká daň/);
    expect(parseGoPlus({ is_open_source: '0' }).flags).toContain('Neoverený kontrakt');
    const ok = parseGoPlus({ is_open_source: '1', buy_tax: '0', sell_tax: '0', dex: [{ liquidity: '100000' }, { liquidity: '50000.5' }] });
    expect(ok).toEqual({ status: 'PASS', flags: [], source: 'GoPlus', liquidityUsd: 150000.5 });
    expect(parseGoPlus(null).status).toBe('UNKNOWN');
  });
  it('RugCheck fails danger risks; issuer controls are accepted only for verified xStocks', () => {
    const rep = { risks: [{ name: 'Mint Authority still enabled', level: 'danger' }, { name: 'Freeze Authority still enabled', level: 'danger' }], score_normalised: 80 };
    expect(parseRugCheck(rep).status).toBe('FAIL');
    expect(parseRugCheck(rep, { issuerTokenized: true })).toMatchObject({ status: 'PASS', source: 'xStocks issuer' });
    expect(parseRugCheck({ risks: [{ name: 'Large Amount of LP Unlocked', level: 'danger' }] }, { issuerTokenized: true }).status).toBe('FAIL');
  });
});

describe('discoveryEngine — Graham / Buffett valuation', () => {
  it('values owner earnings on FDV with 30 % margin of safety', () => {
    const v = valueCandidate(cand());
    // FDV 550M / E 50M = P/E 11 → V = 50M × (8.5 + 2×5) = 925M → intrinsic/token = 925/550 × 10
    expect(v.method).toBe('GRAHAM_OWNER_EARNINGS');
    expect(v.intrinsicPriceUsd).toBeCloseTo(16.8182, 3);
    expect(v.entryPriceUsd).toBeCloseTo(11.7727, 3);
    expect(v.distanceToEntryPct).toBeCloseTo(-15.06, 1);
    expect(v.score).toBeGreaterThanOrEqual(60);
  });
  it('rejects suspicious data and missing fundamentals (never invents values)', () => {
    expect(valueCandidate(cand({ ownerEarningsUsd: 400e6 })).noteSk).toMatch(/Podozrivé/);
    expect(valueCandidate(cand({ ownerEarningsUsd: null })).score).toBe(0);
    expect(valueCandidate(cand({ assetClass: 'TOKENIZED_ETF', ownerEarningsUsd: null, trendValueUsd: 8 })).method).toBe('TREND_VALUE_PROXY');
  });
  it('aggregates holders revenue per gecko id via parent protocol', () => {
    const rows = aggregateOwnerEarnings(
      [
        { defillamaId: '1', total30d: 1e6, total1y: 10e6 },
        { defillamaId: '2', total30d: 0.5e6, total1y: 2e6 },
        { defillamaId: '3', total30d: 9e9, category: 'Stablecoin Issuer' },
      ],
      { protocols: [{ defillamaId: '1', parentProtocol: 'parent#x' }, { defillamaId: '2', geckoId: 'x' }], parentProtocols: [{ id: 'parent#x', gecko_id: 'x' }] },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].geckoId).toBe('x');
    expect(rows[0].ownerEarningsUsd).toBe(12e6);
  });
});

describe('discoveryEngine — watchlist lifecycle', () => {
  const now = '2026-12-07T08:00:00.000Z';
  it('auto-adds quality assets (expensive → WATCH) and auto-removes on failure', () => {
    const pricey = cand({ id: 'a', priceUsd: 20, marketCapUsd: 1e9, fdvUsd: 1.1e9 });
    const d1 = reconcileWatchlist([], [ev(pricey), ev(cand({ id: 'bad' }), { ...PASS, status: 'FAIL', flags: ['Honeypot'] })], new Set(), now);
    expect(d1.added).toEqual(['a']);
    expect(d1.next[0].stage).toBe('WATCH');
    const d2 = reconcileWatchlist(d1.next, [ev(pricey, { ...PASS, liquidityUsd: 10_000 })], new Set(), now);
    expect(d2.next).toHaveLength(0);
    expect(d2.removed[0].reasonSk).toMatch(/likvidita/);
    // missing fresh data → keep last known
    expect(reconcileWatchlist(d1.next, [], new Set(), now).next).toHaveLength(1);
  });
  const item = (o: Partial<WatchItem>): WatchItem => ({
    ...reconcileWatchlist([], [ev(cand())], new Set(), now).next[0],
    ...o,
  });
  it('promotes NEAR_ENTRY only with quiet mode, free slot and capital (weekly → sUSDS → profitable trim)', () => {
    const w = item({ id: 'w', stage: 'NEAR_ENTRY', score: 75 });
    const ctx = { macroGateOpen: true, activePositions: 8, weeklyFreeUsd: 0, susdsAmmoUsd: 0, trimSources: [], ticketUsd: 50 };
    expect(planPromotions([w], { ...ctx, macroGateOpen: false })[0].status).toBe('QUIET_MODE');
    expect(planPromotions([w], { ...ctx, activePositions: 15 })[0].status).toBe('NO_SLOT');
    expect(planPromotions([w], { ...ctx, activePositions: 12 })[0].status).toBe('NO_SLOT');
    expect(planPromotions([w], { ...ctx, weeklyFreeUsd: 60 })[0].capitalSource).toBe('WEEKLY');
    expect(planPromotions([w], { ...ctx, susdsAmmoUsd: 60 })[0].capitalSource).toBe('SUSDS');
    const trims = [
      { symbol: 'LOSS', category: w.category, heat: 99, pnlPct: -5, trimmableUsd: 500 },
      { symbol: 'HOT', category: w.category, heat: 40, pnlPct: 30, trimmableUsd: 500 },
    ];
    const p = planPromotions([w], { ...ctx, trimSources: trims })[0];
    expect(p).toMatchObject({ status: 'PROMOTED', capitalSource: 'TRIM', trimFrom: 'HOT' });
    expect(planPromotions([w], ctx)[0].labelSk).toBe('Čaká na kapitál');
  });
  it('Auto-Sync moves a detected watchlist token into the portfolio with WACB at detection', () => {
    const w = item({ id: 'w', address: '0xAbC' });
    const pos = autoSyncNewPositions([w], [{ symbol: 'GOOD', mintOrAddress: '0xabc', network: 'ARBITRUM', quantity: 3, priceUsd: 9.5, valueUsd: 28.5 }], () => 4.5, now);
    expect(pos[0]).toMatchObject({ id: 'w', wacbUsd: 9.5, quantity: 3, capPct: 4.5 });
    expect(autoSyncNewPositions([w], [{ symbol: 'GOOD', mintOrAddress: '0xabc', network: 'ARBITRUM', quantity: 0.01, priceUsd: 9.5, valueUsd: 0.09 }], () => 4, now)).toHaveLength(0);
  });
  it('removal: suggestion → confirmation AND balance < $1 → realized PnL; never silent', () => {
    const p: DynamicPosition = { id: 'p', symbol: 'GOOD', name: 'Good', assetClass: 'CRYPTO', network: 'ARBITRUM', address: '0xabc', category: 'HIGH_BETA', roleSk: '', capPct: 3, wacbUsd: 10, quantity: 5, lastPriceUsd: 12, scoreAtAdd: 70, addedAt: now };
    const s = suggestRemovals([p], new Map([['p', { id: 'p', scoreNow: 40, security: 'PASS', securityFlags: [], vsBtc90dPct: null }]]), null, false);
    expect(s[0]).toMatchObject({ targetSk: 'Core BTC', realizesLoss: false });
    const conf = [{ id: 'p', confirmedAt: now, exitPriceUsd: 12, quantity: 5 }];
    expect(finalizeRemovals([p], conf, () => 60).removed).toHaveLength(0); // still held
    expect(finalizeRemovals([p], [], () => 0).removed).toHaveLength(0); // not confirmed
    expect(finalizeRemovals([p], conf, () => null).removed).toHaveLength(0); // no sync data
    const f = finalizeRemovals([p], conf, () => 0.4);
    expect(f.removed[0].realizedPnlUsd).toBe(10);
    expect(f.remaining).toHaveLength(0);
  });
});

describe('curatorEngine', () => {
  const q = (o: Partial<RouteQuote>): RouteQuote => ({ venue: 'cow', network: 'ARBITRUM', inUsd: 100, outUnits: 1, outUsd: 99.5, feeGasUsd: 0.1, impactPct: 0.1, feeEstimated: false, ...o });
  it('ranks by net output, max 5, never lists key-only venues', () => {
    const r = rankRoutes([q({ venue: 'openocean', outUsd: 99.9, feeGasUsd: 0.5 }), q({ venue: 'cow' }), q({ venue: '1inch', outUsd: 120 }), null, q({ venue: 'kyberswap', outUsd: 0 })]);
    expect(r.map((x) => x.venue)).toEqual(['openocean', 'cow']);
    expect(r[1]).toMatchObject({ mevProtected: true, verifiedDomain: 'swap.cow.fi' });
  });
  it('GAS GUARD blocks fees > 1 % and suggests accumulating', () => {
    const r = rankRoutes([q({ inUsd: 20, outUsd: 19.5, feeGasUsd: 0.6 })]);
    const g = gasGuard(r, 20);
    expect(g.ok).toBe(false);
    expect(g.minTicketUsd).toBe(60);
    expect(g.noteSk).toMatch(/kumuluj/);
    expect(gasGuard(rankRoutes([q({})]), 100).ok).toBe(true);
  });
  it('native gas note on a new network; consolidation rule; pluggable registry', () => {
    expect(nativeGasNote('BNB', new Set(['ARBITRUM']))).toMatch(/BNB/);
    expect(nativeGasNote('ARBITRUM', new Set(['ARBITRUM']))).toBeNull();
    expect(chooseNetwork([{ network: 'BASE', liquidityUsd: 2e6 }, { network: 'ARBITRUM', liquidityUsd: 1e6 }], new Set(['ARBITRUM'])).network).toBe('ARBITRUM');
    expect(chooseNetwork([{ network: 'BASE', liquidityUsd: 5e6 }, { network: 'ARBITRUM', liquidityUsd: 1e6 }], new Set(['ARBITRUM']))).toMatchObject({ network: 'BASE', isNew: true });
    expect(chooseNetwork([{ network: 'BASE', liquidityUsd: null }], new Set(['SOLANA'])).reasonSk).toMatch(/inde nie je/);
    registerNetwork({ ...getNetwork('BASE')!, id: 'ROBINHOOD', labelSk: 'Robinhood Chain L2 (test)' });
    expect(getNetwork('ROBINHOOD')!.labelSk).toMatch(/test/);
  });
  it('parses public quote payloads', () => {
    const req = { network: 'ARBITRUM' as const, outAddress: '0x', outDecimals: 8, inUsd: 100, outPriceUsd: 50000, nativePriceUsd: 3000 };
    expect(parseCow({ quote: { buyAmount: '199000', feeAmount: '10000' } }, req, 6)).toMatchObject({ outUsd: 99.5, feeGasUsd: 0.01 });
    expect(parseKyber({ data: { routeSummary: { amountOut: '199000', gasUsd: '0.02' } } }, req)?.feeGasUsd).toBe(0.02);
    expect(parseLifi({ estimate: { toAmount: '199000', gasCosts: [{ amountUSD: '0.03' }], feeCosts: [{ amountUSD: '0.25', included: true }] } }, req)?.feeGasUsd).toBe(0.03);
    expect(parseJupiter({ outAmount: '199000', priceImpactPct: '0.001' }, { ...req, network: 'SOLANA', nativePriceUsd: 150 })).toMatchObject({ impactPct: 0.1, feeEstimated: true });
    const hl = parseHyperliquidBook({ levels: [[], [{ px: '20', sz: '3' }, { px: '21', sz: '10' }]] }, { ...req, network: 'HYPERLIQUID', outPriceUsd: 20 });
    expect(hl?.outUnits).toBeCloseTo(3 + (99.93 - 60) / 21, 6);
    expect(parseHyperliquidBook({ levels: [[], [{ px: '20', sz: '1' }]] }, req)).toBeNull(); // too thin
  });
});
