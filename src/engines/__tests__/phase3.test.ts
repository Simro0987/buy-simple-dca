import { afterEach, describe, it, expect, vi } from 'vitest';
import { closesFromKlines, closesFromCoinGecko, fetchVsBtc90d, isBtcBleeder, ratioSeries, relChangePct } from '../btcRelative';
import { parseRugCheck, suggestHeldAltcoinRemovals, suggestRemovals, valueCandidate, type DynamicPosition } from '../discoveryEngine';
import { TRADFI_UNIVERSE } from '../discoverySources';

const line = (n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

describe('90D TOKEN/BTC', () => {
  it('parses Binance klines + CoinGecko and computes the relative change', () => {
    expect(closesFromKlines([[0, '1', '1', '1', '0.0002'], [0, '1', '1', '1', 'x']])).toEqual([0.0002]);
    expect(closesFromCoinGecko({ prices: [[1, 0.5], [2, 0.4]] })).toEqual([0.5, 0.4]);
    expect(relChangePct(line(90, 1, 0.7))).toBe(-30);
    expect(relChangePct(line(30, 1, 0.7))).toBeNull(); // too short → no value
    // TOKENUSDT ÷ BTCUSDT: token flat, BTC +25 % → −20 % vs BTC
    expect(relChangePct(ratioSeries(line(90, 10, 10), line(90, 80000, 100000)))).toBe(-20);
  });
  it('flags only bleeders without strong score', () => {
    expect(isBtcBleeder(-26, 55)).toBe(true);
    expect(isBtcBleeder(-26, null)).toBe(true);
    expect(isBtcBleeder(-26, 75)).toBe(false); // strong fundamentals → keep
    expect(isBtcBleeder(-24.9, 10)).toBe(false);
    expect(isBtcBleeder(null, 10)).toBe(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });
  it('falls back Binance (geo-blocked 451) → CoinGecko, then last known', async () => {
    const cg = { prices: line(91, 0.001, 0.0007).map((v, i) => [i, v]) };
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('coingecko') ? new Response(JSON.stringify(cg), { status: 200 }) : new Response('blocked', { status: 451 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const r = await fetchVsBtc90d('LINK', 'LINK', 'chainlink');
    expect(r).toMatchObject({ vsBtc90dPct: -30, source: 'CoinGecko' });
    // stale cache + all sources down → last known, flagged
    const raw = JSON.parse(localStorage.getItem('phase2_btc_rel_90d_last_known')!);
    raw.LINK.at = 0;
    localStorage.setItem('phase2_btc_rel_90d_last_known', JSON.stringify(raw));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    expect(await fetchVsBtc90d('LINK', 'LINK', 'chainlink')).toMatchObject({ vsBtc90dPct: -30, lastKnown: true });
  });
  it('uses the direct TOKENBTC Binance pair when it exists', async () => {
    const kl = line(90, 0.0002, 0.00025).map((c) => [0, '0', '0', '0', String(c)]);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('symbol=LINKBTC') ? new Response(JSON.stringify(kl)) : new Response('[]'))));
    expect(await fetchVsBtc90d('LINK', 'LINK', null)).toMatchObject({ vsBtc90dPct: 25, source: 'Binance TOKENBTC' });
  });
});

describe('removal panel — BTC bleed flags', () => {
  const p: DynamicPosition = { id: 'p', symbol: 'ALT', name: 'Alt', assetClass: 'CRYPTO', network: 'ARBITRUM', address: '0x1', category: 'HIGH_BETA', roleSk: '', capPct: 3, wacbUsd: 2, quantity: 10, lastPriceUsd: 1.5, scoreAtAdd: 70, addedAt: '' };
  it('Auto-Sync position: bleed + weak score → suggestion with loss warning', () => {
    const s = suggestRemovals([p], new Map([['p', { id: 'p', scoreNow: 62, security: 'PASS', securityFlags: [], vsBtc90dPct: -31 }]]), null, false);
    expect(s[0]).toMatchObject({ targetSk: 'Core BTC', realizesLoss: true, vsBtc90dPct: -31 });
    expect(s[0].reasonSk).toMatch(/Krváca voči BTC \(-31 % za 90 d\)/);
    expect(suggestRemovals([p], new Map([['p', { id: 'p', scoreNow: 80, security: 'PASS', securityFlags: [], vsBtc90dPct: -31 }]]), null, false)).toHaveLength(0);
  });
  it('base advisor altcoin: flagged only when held, bleeding and not strong', () => {
    const s = suggestHeldAltcoinRemovals([
      { symbol: 'NEAR', valueUsd: 120, pnlPct: -12, vsBtc90dPct: -40, score: null, weakFundamentals: false },
      { symbol: 'LINK', valueUsd: 300, pnlPct: 5, vsBtc90dPct: -30, score: 78, weakFundamentals: false },
      { symbol: 'UNI', valueUsd: 50, pnlPct: 3, vsBtc90dPct: -27, score: 78, weakFundamentals: true },
      { symbol: 'AAVE', valueUsd: 0.5, pnlPct: -1, vsBtc90dPct: -60, score: null, weakFundamentals: true },
    ]);
    expect(s.map((x) => x.symbol)).toEqual(['NEAR', 'UNI']);
    expect(s[0]).toMatchObject({ kind: 'CORE_ALT', realizesLoss: true, id: 'core:NEAR' });
  });
});

describe('tokenized stocks universe', () => {
  it('accepts issuer custody concentration for verified xStocks only', () => {
    const rep = { risks: [{ name: 'High ownership', level: 'danger' }, { name: 'Single holder ownership', level: 'danger' }] };
    expect(parseRugCheck(rep, { issuerTokenized: true }).status).toBe('PASS');
    expect(parseRugCheck(rep).status).toBe('FAIL');
  });
  it('includes the verified blue chips, Solana mints, 5-year median label (no P/E)', () => {
    const syms = TRADFI_UNIVERSE.map((t) => t.symbol);
    expect(syms).toEqual(expect.arrayContaining(['AAPLx', 'MSFTx', 'TSLAx', 'GOOGLx', 'AMZNx', 'NVDAx', 'METAx']));
    for (const t of TRADFI_UNIVERSE) expect(t.mint).toMatch(/^Xs[1-9A-HJ-NP-Za-km-z]{41,42}$/);
    const v = valueCandidate({ id: 'x', symbol: 'NVDAx', name: 'NVIDIA', assetClass: 'TOKENIZED_STOCK', network: 'SOLANA', address: 'Xs', priceUsd: 130, marketCapUsd: null, fdvUsd: null, liquidityUsd: 3e6, volume24hUsd: null, ownerEarningsUsd: null, earningsGrowthPct: null, trendValueUsd: 110, athChangePct: -10, change30dPct: 2, change1yPct: 20, source: 't' });
    expect(v.method).toBe('TREND_VALUE_PROXY');
    expect(v.noteSk).toMatch(/^Fallback: 5R medián ceny$/);
    expect(v.noteSk).not.toMatch(/P\/E \d/);
  });
});
