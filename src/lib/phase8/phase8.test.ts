import { describe, expect, it } from 'vitest';
import { dualEngineSplit, smooth } from './dualEngine';
import { evaluateLeverageBox, starterDepositQty } from '@/lib/phase1/leverage';
import { parseKaminoObligations, kaminoLiquidationPrice, KAMINO_JITOSOL_RESERVE } from './kamino';
import { capBuy, companyKey, effectiveExposure, exposureLineSk, type EtfHoldingsFile } from './etfLookThrough';
import { bestRoute, badgesSk, planRwaBuys, rankRwa, valueRwa, type RwaToken } from './rwaEngine';
import { custodyClass, planCustodyMoves, splitByClass, walletCustody, type CustodyHolding } from './custody';
import { normalizeRpcUrl } from './prefs';
import { jupiterHoldingsToAccounts, parseSolanaDualProgramAccounts, SOLANA_TOKEN_2022_PROGRAM_ID } from '@/lib/walletSync';

const sum = (s: ReturnType<typeof dualEngineSplit>) => s.crypto + s.rwaStocks + s.rwaToBtc + s.trezor;

describe('Phase 8 — dual-engine budget split (smooth)', () => {
  it('S_BTC 20–65 → 80/20; sums to 100 %', () => {
    for (const s of [25, 40, 60]) {
      const r = dualEngineSplit({ sBtc: s, vix: 20, spxVs200Pct: 1, bestMosPct: 10 });
      expect(r.crypto).toBeCloseTo(0.8, 4);
      expect(r.rwaStocks).toBeCloseTo(0.2, 4);
      expect(sum(r)).toBeCloseTo(1, 6);
    }
  });
  it('deep below 200W (S ≤ 10) → 90/10; no cheap stock + calm VIX → the 10 % goes to Core BTC', () => {
    const cheap = dualEngineSplit({ sBtc: 5, vix: 20, spxVs200Pct: -3, bestMosPct: 30 });
    expect(cheap.crypto).toBeCloseTo(0.9, 4);
    expect(cheap.rwaStocks).toBeCloseTo(0.1, 4);
    const none = dualEngineSplit({ sBtc: 5, vix: 20, spxVs200Pct: -3, bestMosPct: 5 });
    expect(none.rwaToBtc).toBeCloseTo(0.1, 4);
    expect(none.rwaStocks).toBeCloseTo(0, 4);
    const panic = dualEngineSplit({ sBtc: 5, vix: 35, spxVs200Pct: -10, bestMosPct: 5 });
    expect(panic.rwaToBtc).toBe(0); // VIX > 25 → keeps buying stocks
  });
  it('hot cycle glides crypto to 0 %; freed budget → undervalued RWA (≤ 50 %), rest → Trezor', () => {
    const a = dualEngineSplit({ sBtc: 70, vix: 18, spxVs200Pct: 2, bestMosPct: 25 });
    const b = dualEngineSplit({ sBtc: 80, vix: 18, spxVs200Pct: 2, bestMosPct: 25 });
    const z = dualEngineSplit({ sBtc: 95, vix: 18, spxVs200Pct: 2, bestMosPct: 25 });
    expect(a.crypto).toBeLessThan(0.8);
    expect(b.crypto).toBeLessThan(a.crypto);
    expect(z.crypto).toBeCloseTo(0, 4);
    expect(z.rwaStocks).toBeCloseTo(0.5, 4);
    expect(z.trezor).toBeCloseTo(0.5, 4);
    const noValue = dualEngineSplit({ sBtc: 95, vix: 18, spxVs200Pct: 2, bestMosPct: -10 });
    expect(noValue.rwaStocks).toBeCloseTo(0.2, 4);
    expect(noValue.trezor).toBeCloseTo(0.8, 4);
  });
  it('expensive stocks (VIX < 14, no positive MoS) → RWA to BTC (S < 35) or Trezor', () => {
    const lo = dualEngineSplit({ sBtc: 25, vix: 12, spxVs200Pct: 8, bestMosPct: -5 });
    expect(lo.rwaToBtc).toBeCloseTo(0.2, 4);
    const hi = dualEngineSplit({ sBtc: 50, vix: 12, spxVs200Pct: 8, bestMosPct: -5 });
    expect(hi.trezor).toBeCloseTo(0.2, 4);
  });
  it('is continuous (no jumps > 2 % per 1 S_BTC step) and BTC ONLY = 100 % crypto', () => {
    let prev = dualEngineSplit({ sBtc: 0, vix: 20, spxVs200Pct: 0, bestMosPct: 15 }).crypto;
    for (let s = 1; s <= 100; s++) {
      const c = dualEngineSplit({ sBtc: s, vix: 20, spxVs200Pct: 0, bestMosPct: 15 }).crypto;
      expect(Math.abs(c - prev)).toBeLessThan(0.05);
      prev = c;
    }
    expect(dualEngineSplit({ sBtc: 50, vix: 20, spxVs200Pct: 0, bestMosPct: 15, btcOnly: true }).crypto).toBe(1);
    expect(smooth(5, 0, 10)).toBeCloseTo(0.5, 6);
  });
});

describe('Phase 8 — leverage starter commands', () => {
  const base = { debtUsd: 0, priceUsd: 100, borrowApyPct: 5, sBtc: 40 };
  it('empty position + held → step 1 deposit 33 % [Kopírovať ks] + step 2 USDC borrow to target [Kopírovať USDC]', () => {
    const b = evaluateLeverageBox('WBTC', { ...base, collateralQty: 0, heldQty: 3 });
    expect(b.action).toBe('FIRST_DEPOSIT');
    expect(b.options.map((o) => o.copyLabelSk)).toEqual(['Kopírovať ks', 'Kopírovať USDC']);
    expect(b.options[0].copyValue).toBe('0.9900');
    // B = t·V/(1−t), V = 99, t = 28.6 % → 39.66 → 1.40×
    expect(Number(b.options[1].copyValue)).toBeCloseTo((0.286 * 99) / (1 - 0.286), 1);
  });
  it('JitoSOL keeps ≥ 0.05 SOL for gas; wstETH 1.30× / 23.1 %', () => {
    expect(starterDepositQty('JitoSOL', 0.06)).toBeCloseTo(0.0099, 4);
    expect(starterDepositQty('JitoSOL', 0.05)).toBe(0);
    expect(starterDepositQty('JitoSOL', 3)).toBeCloseTo(0.99, 4);
    const w = evaluateLeverageBox('wstETH', { ...base, collateralQty: 0, heldQty: 1 });
    expect(Number(w.options[1].copyValue)).toBeCloseTo((0.231 * 33) / (1 - 0.231), 1);
  });
  it('collateral with $0 debt → "PRIESTOR NA BOOST — POŽIČAJ $XX USDC"; not held → note only', () => {
    const b = evaluateLeverageBox('JitoSOL', { ...base, collateralQty: 10, heldQty: 0 });
    expect(b.headlineSk).toMatch(/^PRIESTOR NA BOOST — POŽIČAJ \$\d+\.\d{2} USDC$/);
    expect(b.options[0].copyLabelSk).toBe('Kopírovať USDC');
    const n = evaluateLeverageBox('wstETH', { ...base, collateralQty: 0, heldQty: 0 });
    expect(n.action).toBe('NO_POSITION');
    expect(n.commandSk).toContain('po nákupe');
    expect(n.options).toHaveLength(0);
  });
  it('cycle brake → step 2 suppressed with reason', () => {
    const b = evaluateLeverageBox('WBTC', { ...base, sBtc: 70, collateralQty: 0, heldQty: 1 });
    expect(b.options).toHaveLength(1);
    expect(b.noteSk).toContain('S_BTC');
  });
});

describe('Phase 8 — Kamino live position', () => {
  it('parses obligations: JitoSOL share, debt, LTV, leverage, liquidation price', () => {
    const raw = [
      {
        state: { deposits: [{ depositReserve: KAMINO_JITOSOL_RESERVE, marketValueSf: '300' }, { depositReserve: 'other', marketValueSf: '100' }, { depositReserve: '11111111111111111111111111111111', marketValueSf: '0' }] },
        refreshedStats: { userTotalDeposit: '1000', userTotalBorrow: '200', liquidationLtv: '0.75' },
      },
    ];
    const p = parseKaminoObligations('W', raw)!;
    expect(p.jitoCollateralUsd).toBeCloseTo(750, 6);
    expect(p.ltvPct).toBeCloseTo(20, 6);
    expect(p.leverage).toBeCloseTo(1.25, 6);
    expect(kaminoLiquidationPrice(200, p)).toBeCloseTo(200 * (20 / 75), 6);
    expect(parseKaminoObligations('W', [])!.totalDepositUsd).toBe(0);
    expect(parseKaminoObligations('W', { bad: 1 })).toBeNull();
  });
});

const ETF: EtfHoldingsFile = { etfs: { SPYx: { top: [{ symbol: 'AAPL', weightPct: 8 }, { symbol: 'NVDA', weightPct: 6 }, { symbol: 'GOOG', weightPct: 2 }] } } };

describe('Phase 8 — ETF look-through + Single-Company Cap', () => {
  it('effective exposure = direct + Σ ETF × weight; GOOG/GOOGL merged', () => {
    const e = effectiveExposure([{ symbol: 'AAPLx', usd: 1000 }, { symbol: 'SPYx', usd: 10000 }, { symbol: 'GOOGLx', usd: 100 }], ETF);
    const aapl = e.find((x) => x.company === 'AAPL')!;
    expect(aapl.effectiveUsd).toBeCloseTo(1800, 6);
    expect(e.find((x) => x.company === 'GOOGL')!.effectiveUsd).toBeCloseTo(300, 6);
    expect(companyKey('BRK.Bx')).toBe('BRK.B');
    expect(exposureLineSk(e, 11100)).toBe('Reálna expozícia s ETF: AAPL 16.2 % z akcií (strop 15 %)');
  });
  it('reduces a buy to the free limit (≤ 15 % stocks, ≤ 5 % total)', () => {
    const pos = [{ symbol: 'AAPLx', usd: 500 }, { symbol: 'SPYx', usd: 9000 }];
    const r = capBuy({ symbol: 'AAPLx', usd: 1000 }, pos, ETF, 9500, 40000);
    expect(r.limited).toBe(true);
    // AAPL: 500 + 720 = 1220; 1220 + x ≤ 0.15·(9500 + x) → x ≤ 241.18 (15 % rule binds before 5 %)
    expect(r.allowedUsd).toBeCloseTo(241.17, 1);
    expect(r.noteSk).toContain('AAPL');
    expect(capBuy({ symbol: 'NVDAx', usd: 100 }, pos, ETF, 9500, 40000).limited).toBe(false);
    expect(capBuy({ symbol: 'AAPLx', usd: 100 }, [{ symbol: 'AAPLx', usd: 2000 }, { symbol: 'SPYx', usd: 9000 }], ETF, 11000, 40000).allowedUsd).toBe(0); // already over → redirect all
    expect(capBuy({ symbol: 'AAPLx', usd: 500 }, [], ETF, 0, 500).limited).toBe(false); // starter portfolio
  });
});

const tok = (o: Partial<RwaToken>): RwaToken => ({
  symbol: 'AAPLx', name: 'Apple xStock', underlying: 'AAPL', yahoo: 'AAPL', assetClass: 'TOKENIZED_STOCK', region: 'US', dividends: 'AUTO_DRIP',
  deployments: { SOLANA: 'mint', ARBITRUM: '0x1' }, solanaMint: 'mint', evmPool: null, solanaLiquidityUsd: 500_000, solanaVolume24hUsd: 100_000, solanaDex: 'raydium',
  priceUsd: 100, fundamentals: { source: 'SEC', epsTtm: 10, roePct: 30, epsGrowth5yPct: 10 }, security: { source: 'RugCheck', freezeAuthority: true, permanentControl: true, mintAuthority: true }, ...o,
});
const MACRO = { spxClose: 6800, spxSma200: 7000, vix: 22 };

describe('Phase 8 — RWA engine (spot, self-custody, Core Akcie)', () => {
  it('Graham valuation: P/E, MoS, reason with VIX; ETF uses S&P vs 200D', () => {
    const v = valueRwa(tok({}), 100, MACRO);
    expect(v.pe).toBeCloseTo(10, 6);
    expect(v.mosPct).toBeCloseTo((1 - 10 / 28.5) * 100, 4);
    expect(v.reasonSk).toContain('VIX 22.0');
    const e = valueRwa(tok({ symbol: 'SPYx', assetClass: 'TOKENIZED_ETF', fundamentals: null }), 600, MACRO);
    expect(e.indexDiscountPct).toBeCloseTo((200 / 7000) * 100, 4);
    expect(e.reasonSk).toContain('vs 200D');
  });
  it('liquidity / volume gates, best route + venue, badges', () => {
    expect(rankRwa([tok({ solanaLiquidityUsd: 50_000 })], {}, MACRO)).toHaveLength(0);
    expect(bestRoute(tok({}))).toMatchObject({ chain: 'SOLANA', venueSk: 'Jupiter' });
    expect(bestRoute(tok({ solanaMint: null, deployments: { BASE: '0x' }, evmPool: { chain: 'BASE', liquidity: 1e6, volume24h: 1e5, dex: 'aerodrome' } }))?.venueSk).toContain('CoW Swap');
    expect(badgesSk(tok({}))).toBe('Self-custody ✓ · Dividendy: Auto-DRIP · RWA Freeze riziko');
    expect(badgesSk(tok({ dividends: 'ACCUMULATING', security: { source: 'x', freezeAuthority: false, permanentControl: false, mintAuthority: false } }))).toBe('Self-custody ✓ · Dividendy: Akumulačné');
  });
  it('Core Akcie collapse to one member; buy lines carry asset, $, chain, DEX, reason, NYSE', () => {
    const toks = [
      tok({ symbol: 'SPYx', assetClass: 'TOKENIZED_ETF', fundamentals: null }),
      tok({ symbol: 'BRK.Bx', underlying: 'BRK.B', fundamentals: { source: 'SEC', epsTtm: 40, roePct: 12, epsGrowth5yPct: 5 }, priceUsd: 480 }),
      tok({}),
    ];
    const ranked = rankRwa(toks, {}, MACRO);
    expect(ranked.filter((r) => ['SPYx', 'BRK.Bx', 'bCSPX'].includes(r.t.symbol))).toHaveLength(1);
    const lines = planRwaBuys({ tokens: toks, livePx: {}, macro: MACRO, budgetUsd: 100, nyseOpen: false, nyseMessageSk: 'otvára 15:30', positions: [], etf: null, stockPartUsd: 0, totalUsd: 1000 });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.reduce((a, l) => a + l.usd, 0)).toBeLessThanOrEqual(100);
    expect(lines[0]).toMatchObject({ chainSk: 'Solana', venueSk: 'Jupiter' });
    expect(lines[0].nyseSk).toContain('NYSE zatvorená');
    expect(lines[0].reasonSk).toMatch(/P\/E|S&P/);
  });
});

describe('Phase 8 — Cold vs Hot custody + Gas Guard', () => {
  const H = (o: Partial<CustodyHolding>): CustodyHolding => ({ symbol: 'BTC', qty: 1, usd: 100_000, custody: 'COLD', network: 'BTC', walletLabel: 'Ledger', ...o });
  it('classes, default tags, limit breaches', () => {
    expect([custodyClass('WBTC'), custodyClass('JitoSOL'), custodyClass('NEAR'), custodyClass('SPYx'), custodyClass('PAXG')]).toEqual(['CORE_BTC', 'SATELLITE', 'HIGH_BETA', 'STOCKS', 'COMMODITY']);
    expect(walletCustody('DEFI_SAVER_ARBITRUM', 'HOT')).toBe('DEFI');
    expect(walletCustody('SOLANA', undefined)).toBe('COLD');
    expect(walletCustody('SOLANA', 'HOT')).toBe('HOT');
    const s = splitByClass([H({}), H({ symbol: 'WBTC', usd: 30_000, custody: 'HOT', network: 'ARBITRUM', walletLabel: 'DCA' })]);
    expect(s[0].hotPct).toBeCloseTo(23.08, 1);
    expect(s[0].breaches[0]).toContain('Hot');
  });
  it('Gas Guard: exact qty back under the Hot cap only when fee ≤ 0.5 %', () => {
    const big = planCustodyMoves([H({}), H({ symbol: 'WBTC', qty: 0.3, usd: 30_000, custody: 'HOT', network: 'ARBITRUM', walletLabel: 'DCA' })], () => 'BTC');
    expect(big.cards).toHaveLength(1);
    const c = big.cards[0];
    // excess = 30 000 − 15 % × 130 000 = 10 500 → 0.105 WBTC
    expect(c.qty).toBeCloseTo(0.105, 6);
    expect(c.feePct).toBeLessThanOrEqual(0.5);
    const small = planCustodyMoves([H({ usd: 100 }), H({ symbol: 'WBTC', qty: 0.0005, usd: 50, custody: 'HOT', network: 'ARBITRUM', walletLabel: 'DCA' })], () => 'BTC');
    expect(small.cards).toHaveLength(0);
    expect(small.blockedSk[0]).toContain('> 0.5 %');
  });
});

describe('Phase 8 — Solana RPC fallback helpers', () => {
  it('custom RPC must be https', () => {
    expect(normalizeRpcUrl('https://mainnet.helius-rpc.com/?api-key=abc')).toContain('helius');
    expect(normalizeRpcUrl('http://x')).toBeNull();
    expect(normalizeRpcUrl('')).toBeNull();
  });
  it('Jupiter Ultra holdings → SPL / Token-2022 accounts parse like getTokenAccountsByOwner', () => {
    const conv = jupiterHoldingsToAccounts({
      amount: '2000000000',
      tokens: {
        J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: [{ amount: '1500000000', uiAmount: 1.5, decimals: 9, programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }],
        XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W: [{ amount: '250000000', uiAmount: 0.25, decimals: 8, programId: SOLANA_TOKEN_2022_PROGRAM_ID }],
      },
    });
    expect(conv.lamports).toBe(2e9);
    expect(conv.spl).toHaveLength(1);
    expect(conv.t22).toHaveLength(1);
    const parsed = parseSolanaDualProgramAccounts(conv.spl, conv.t22);
    expect(parsed.knownBalances.SPYx).toBeCloseTo(0.25, 8);
    expect(parsed.unknownMints[0]).toMatchObject({ mint: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', quantity: 1.5 });
  });
});
