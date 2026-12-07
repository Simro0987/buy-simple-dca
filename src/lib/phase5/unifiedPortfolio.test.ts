import { describe, it, expect } from 'vitest';
import { buildUnifiedPositions, filterUnified, summarizeUnified, stateLayersFor, dynamicClassRole, type LayerContext } from './unifiedPortfolio';

const ctx: LayerContext = { btcPriceUsd: 100000, coldStorageBtc: 0.03, arbWbtc: 0.015, defiDebtUsdc: 300, leveragePositions: {} };
const dca = [
  { asset: { symbol: 'BTC', name: 'Bitcoin', category: 'CORE' as const }, quantity: 0.042, priceUsd: 100000, valueUsd: 4200, avgCostUsd: 80000, pnlUsdPct: 25 },
  { asset: { symbol: 'SOL', name: 'Solana', category: 'SATELLITE' as const }, quantity: 5, priceUsd: 200, valueUsd: 1000, avgCostUsd: null, pnlUsdPct: null },
  { asset: { symbol: 'HYPE', name: 'Hyperliquid', category: 'HIGH_BETA' as const }, quantity: 10, priceUsd: 30, valueUsd: 300, avgCostUsd: null, pnlUsdPct: null },
  { asset: { symbol: 'MSTRx', name: 'MicroStrategy xStock', category: 'PROXY' as const }, quantity: 1, priceUsd: 400, valueUsd: 400, avgCostUsd: null, pnlUsdPct: null },
  { asset: { symbol: 'AAVE', name: 'Aave', category: 'SATELLITE' as const }, quantity: 0, priceUsd: 300, valueUsd: 0, avgCostUsd: null, pnlUsdPct: null },
];
const vault = [
  { symbol: 'sUSDS' as const, nameSk: 'sUSDS', network: 'ARBITRUM', quantity: 800, priceUsd: 1, valueUsd: 800 },
  { symbol: 'GLDx' as const, nameSk: 'GLDx', network: 'SOLANA', quantity: 1, priceUsd: 300, valueUsd: 300 },
  { symbol: 'SPYx' as const, nameSk: 'SPYx', network: 'SOLANA', quantity: 0.5, priceUsd: 600, valueUsd: 300 },
  { symbol: 'BRK.Bx' as const, nameSk: 'BRK.Bx', network: 'SOLANA', quantity: 0, priceUsd: 500, valueUsd: 0 },
];
const dyn = [
  { id: 'SOLANA:googl', symbol: 'GOOGLx', name: 'Alphabet xStock', assetClass: 'TOKENIZED_STOCK' as const, network: 'SOLANA', address: 'googl', category: 'SATELLITE' as const, wacbUsd: 180, quantity: 1, lastPriceUsd: 200 },
  { id: 'ETHEREUM:paxg', symbol: 'PAXG', name: 'Pax Gold', assetClass: 'TOKENIZED_COMMODITY' as const, network: 'ETHEREUM', address: 'paxg', category: 'VAULT_PERMANENT' as const, wacbUsd: 2500, quantity: 0.1, lastPriceUsd: 2600 },
];
const wallet = [
  { key: 'SOLANA:googl', symbol: 'GOOGLx', name: 'Alphabet', network: 'SOLANA', mintOrAddress: 'GOOGL', quantity: 1, priceUsd: 200, valueUsd: 200, avgBuyPriceUsd: 0 },
  { key: 'SOLANA:bonk', symbol: 'BONK', name: 'Bonk', network: 'SOLANA', mintOrAddress: 'bonk', quantity: 1e6, priceUsd: 0.00002, valueUsd: 20, avgBuyPriceUsd: 0.00001 },
  { key: 'SOLANA:dust', symbol: 'DUST', name: 'Dust', network: 'SOLANA', mintOrAddress: 'dust', quantity: 1, priceUsd: 0.5, valueUsd: 0.5, avgBuyPriceUsd: 0 },
];
const all = buildUnifiedPositions({ dcaHoldings: dca, vaultHoldings: vault, dynamicPositions: dyn, walletTokens: wallet, ctx });

describe('Phase 5 — unified multi-asset portfolio', () => {
  it('one list: crypto + stocks/ETF + commodities + reserve, no dust / zero rows, no double count of Auto-Sync', () => {
    expect(all.map((p) => p.symbol).sort()).toEqual(['BONK', 'BTC', 'GLDx', 'GOOGLx', 'HYPE', 'MSTRx', 'PAXG', 'SOL', 'SPYx', 'sUSDS'].sort());
    expect(all.filter((p) => p.symbol === 'GOOGLx')).toHaveLength(1);
    expect(all[0].symbol).toBe('BTC'); // sorted by value
  });
  it('totals = sum of every class; class split; benchmark base = crypto DCA only', () => {
    const s = summarizeUnified(all, 5000, 123.456);
    // 4200+1000+300+400 + 800+300+300 + 200 (GOOGLx) + 20 (BONK) + 260 (PAXG) = 7780
    expect(s.totalUsd).toBe(7780);
    expect(s.unrealizedPnlUsd).toBe(2780);
    expect(s.unrealizedPnlPct).toBe(55.6);
    expect(s.realizedUsd).toBe(123.46);
    const by = Object.fromEntries(s.byClass.map((c) => [c.key, c.usd]));
    expect(by).toEqual({ CORE_BTC: 4200, CRYPTO_ALT: 1320, STOCKS_ETF: 900, COMMODITY: 560, RESERVE: 800 });
    expect(s.byClass.reduce((a, c) => a + c.usd, 0)).toBeCloseTo(s.totalUsd, 6);
    // benchmark: BTC + SOL + HYPE + MSTRx (existing crypto DCA basket) — no SPYx/GLDx/sUSDS/wallet tokens
    expect(s.benchmarkBaseUsd).toBe(5900);
    expect(summarizeUnified([], 0, 0).byClass.every((c) => c.pct === 0)).toBe(true);
    expect(summarizeUnified(all, 0, 0).unrealizedPnlUsd).toBeNull(); // no cost basis → no fake PnL
  });
  it('roles: STABILITA / MUNÍCIA / CORE / SATELIT / HIGH-BETA / PROXY', () => {
    const role = (s: string) => all.find((p) => p.symbol === s)!.role;
    expect([role('BTC'), role('SOL'), role('HYPE'), role('MSTRx'), role('SPYx'), role('sUSDS'), role('GLDx'), role('PAXG')]).toEqual([
      'CORE', 'SATELIT', 'HIGH-BETA', 'PROXY', 'CORE AKCIE', 'MUNÍCIA', 'MUNÍCIA', 'STABILITA',
    ]);
    expect(dynamicClassRole({ assetClass: 'TOKENIZED_ETF', category: 'VAULT_PERMANENT' })).toEqual({ assetClass: 'STOCKS_ETF', role: 'STABILITA' });
  });
  it('filters: Všetko | Krypto | Akcie & ETF | Komodity | Rezerva (watchlist assets land in their class)', () => {
    const syms = (f: Parameters<typeof filterUnified>[1]) => filterUnified(all, f).map((p) => p.symbol).sort();
    expect(filterUnified(all, 'ALL')).toHaveLength(all.length);
    expect(syms('CRYPTO')).toEqual(['BONK', 'BTC', 'HYPE', 'SOL']);
    expect(syms('STOCKS')).toEqual(['GOOGLx', 'MSTRx', 'SPYx']);
    expect(syms('COMMODITY')).toEqual(['GLDx', 'PAXG']);
    expect(syms('RESERVE')).toEqual(['sUSDS']);
    const n = ['CRYPTO', 'STOCKS', 'COMMODITY', 'RESERVE'].reduce((a, f) => a + filterUnified(all, f as never).length, 0);
    expect(n).toBe(all.length); // every position is in exactly one filter
  });
  it('Rozklad stavov: Voľné + Stakované + Kolaterál − Dlh = Čistá', () => {
    const b = stateLayersFor('BTC', 0.042, 100000, ctx);
    expect([b.free, b.staked, b.collateral, b.debt, b.debtUsd]).toEqual([0.03, 0, 0.015, 0.003, 300]);
    expect(b.net).toBeCloseTo(b.free + b.staked + b.collateral - b.debt, 12);
    expect(b.net).toBeCloseTo(0.042, 9);
    const s = stateLayersFor('SOL', 5, 200, { ...ctx, leveragePositions: { JitoSOL: { collateralQty: 2, debtUsd: 100 } } });
    expect(s.free).toBe(3);
    expect(s.collateral).toBe(2);
    expect(s.net).toBeCloseTo(4.5, 9);
    expect(stateLayersFor('sUSDS', 800, 1, ctx).staked).toBe(800);
  });
});

describe('Phase 6 — debt line in USDC first', () => {
  it('formats "Dlh: -$368 USDC (-0.0078 BTC)"', async () => {
    const { formatDebtLine } = await import('./unifiedPortfolio');
    expect(formatDebtLine(368.2, 0.0078, 'BTC')).toBe('Dlh: -$368 USDC (-0.0078 BTC)');
    expect(formatDebtLine(0, 0, 'SOL')).toBe('Dlh: $0 USDC');
  });
});
