// Phase 8 — RWA engine: global multi-chain discovery (spot only, self-custody), valuation, Core Akcie, buy lines.
import { allocateWithMinBuy } from '@/lib/phase85/budget';
import { CAP_MIN_STOCK_USD, capBuy, type EtfHoldingsFile, type StockPosition } from './etfLookThrough';

export type RwaClass = 'TOKENIZED_STOCK' | 'TOKENIZED_ETF' | 'TOKENIZED_COMMODITY';
export interface RwaToken {
  symbol: string;
  name: string;
  underlying: string;
  yahoo: string | null;
  assetClass: RwaClass;
  region: 'US' | 'EUROPE' | 'ASIA' | 'EM';
  dividends: 'AUTO_DRIP' | 'ACCUMULATING';
  deployments: Record<string, string>;
  solanaMint: string | null;
  evmPool: { liquidity: number; volume24h: number; dex: string | null; chain: string } | null;
  solanaLiquidityUsd: number;
  solanaVolume24hUsd: number;
  solanaDex: string | null;
  priceUsd: number | null;
  fundamentals: { source: 'SEC' | 'Yahoo'; epsTtm: number | null; peTtm?: number | null; roePct: number | null; epsGrowth5yPct: number | null } | null;
  security: { source: string; freezeAuthority: boolean; permanentControl: boolean; mintAuthority: boolean } | null;
}
export interface RwaUniverseFile {
  generatedAt?: string;
  tokens: RwaToken[];
}
export interface RwaMacroFile {
  generatedAt?: string;
  asOf?: string;
  spxClose: number;
  spxSma200: number;
  vix: number;
}

/** Core Akcie = one category / one cap, separate positions; the engine picks the cheaper / more efficient one. */
export const CORE_AKCIE = ['SPYx', 'bCSPX', 'BRK.Bx'] as const;
export const CORE_AKCIE_CAP_OF_STOCKS = 0.5;
const isCore = (sym: string) => (CORE_AKCIE as readonly string[]).includes(sym);
export const MIN_LIQUIDITY_USD = 100_000;
export const MIN_VOLUME_24H_USD = 10_000;
/** Phase 8.5: minimum per transaction on Solana / L2 */
export const MIN_BUY_USD = 20;

/** Venues (spot only, no perps). Quotes only where a free keyless API exists (Jupiter, CoW, OpenOcean). */
export const CHAIN_VENUE_SK: Record<string, string> = {
  SOLANA: 'Jupiter',
  ARBITRUM: 'CoW Swap / 1inch / OpenOcean',
  BASE: 'CoW Swap / Matcha / 1inch',
  OPTIMISM: '1inch / OpenOcean',
  POLYGON: '1inch / OpenOcean',
  AVALANCHE: 'OpenOcean / 1inch',
  BNB: 'OpenOcean / 1inch',
  HYPERLIQUID: 'Hyperliquid Spot',
  ROBINHOOD: 'Arcus.xyz',
};
const CHAIN_LABEL: Record<string, string> = { SOLANA: 'Solana', ARBITRUM: 'Arbitrum', BASE: 'Base', OPTIMISM: 'Optimism', POLYGON: 'Polygon', AVALANCHE: 'Avalanche', BNB: 'BNB', HYPERLIQUID: 'HyperEVM', ROBINHOOD: 'Robinhood Chain' };

export interface RwaValuation {
  pe: number | null;
  mosPct: number | null;
  /** Graham fair price (stocks only) */
  intrinsicPriceUsd?: number | null;
  /** "kupuj pod" = intrinsic × (1 − 30 % margin of safety) — same rule as the watchlist */
  entryPriceUsd?: number | null;
  /** ETF: S&P discount to 200D in % (positive = below 200D) */
  indexDiscountPct: number | null;
  score: number;
  reasonSk: string;
}

/** same margin of safety as discovery (Phase 2/7): kupuj pod = 70 % of Graham fair value */
export const MARGIN_OF_SAFETY = 0.3;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Graham (same as Phase 7 discovery): fair P/E = 8.5 + 2g (g clamped 0–10), MoS = 1 − P/E / fair P/E. */
export function valueRwa(t: RwaToken, priceUsd: number | null, macro: RwaMacroFile | null): RwaValuation {
  const vixTxt = macro ? `VIX ${macro.vix.toFixed(1)}` : 'VIX —';
  if (t.assetClass === 'TOKENIZED_STOCK') {
    const f = t.fundamentals;
    const pe = f?.epsTtm && f.epsTtm > 0 && priceUsd ? priceUsd / f.epsTtm : f?.peTtm && f.peTtm > 0 ? f.peTtm : null;
    if (pe === null) return { pe: null, mosPct: null, indexDiscountPct: null, score: 0, reasonSk: `P/E — (bez fundamentov) · ${vixTxt}` };
    const g = clamp(f?.epsGrowth5yPct ?? 0, 0, 10);
    const mos = (1 - pe / (8.5 + 2 * g)) * 100;
    const roe = f?.roePct ?? null;
    const quality = roe === null ? 0.5 : clamp(roe / 20, 0, 1);
    const score = clamp(50 + mos, 0, 100) * (0.6 + 0.4 * quality);
    const intrinsic = priceUsd && pe > 0 ? (priceUsd / pe) * (8.5 + 2 * g) : null;
    return { pe, mosPct: mos, intrinsicPriceUsd: intrinsic, entryPriceUsd: intrinsic === null ? null : intrinsic * (1 - MARGIN_OF_SAFETY), indexDiscountPct: null, score, reasonSk: `P/E ${pe.toFixed(1)}× · MoS ${mos >= 0 ? '+' : ''}${mos.toFixed(0)} %${roe !== null ? ` · ROE ${roe.toFixed(0)} %` : ''} (${f!.source}) · ${vixTxt}` };
  }
  if (t.assetClass === 'TOKENIZED_ETF') {
    const disc = macro ? ((macro.spxSma200 - macro.spxClose) / macro.spxSma200) * 100 : null;
    const score = disc === null ? 0 : clamp(50 + disc * 5, 0, 100);
    return { pe: null, mosPct: null, indexDiscountPct: disc, score, reasonSk: `S&P 500 ${disc === null ? '—' : `${(-disc).toFixed(1)} % vs 200D`} · ${vixTxt}` };
  }
  // commodity (gold): hedge value rises with VIX
  const score = macro ? clamp((macro.vix - 15) * 4, 0, 100) : 0;
  return { pe: null, mosPct: null, indexDiscountPct: null, score, reasonSk: `Komodita (hedge) · ${vixTxt}` };
}

/** Best allowed chain + venue: Solana when its pool is deep enough, else the deepest allowed EVM pool. */
export function bestRoute(t: RwaToken): { chain: string; chainSk: string; venueSk: string; liquidityUsd: number; volume24hUsd: number } | null {
  const sol = t.solanaMint && t.deployments.SOLANA ? { chain: 'SOLANA', liquidityUsd: t.solanaLiquidityUsd, volume24hUsd: t.solanaVolume24hUsd } : null;
  const evm = t.evmPool && t.deployments[t.evmPool.chain] ? { chain: t.evmPool.chain, liquidityUsd: t.evmPool.liquidity, volume24hUsd: t.evmPool.volume24h } : null;
  const pick = [sol, evm].filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
  if (!pick) return null;
  return { ...pick, chainSk: CHAIN_LABEL[pick.chain] ?? pick.chain, venueSk: CHAIN_VENUE_SK[pick.chain] ?? '—' };
}

export function badgesSk(t: RwaToken): string {
  const div = t.dividends === 'ACCUMULATING' ? 'Akumulačné' : 'Auto-DRIP';
  const freeze = t.security ? t.security.freezeAuthority || t.security.permanentControl : true;
  return `Self-custody ✓ · Dividendy: ${div}${freeze ? ' · RWA Freeze riziko' : ''}`;
}

export interface RwaBuyLine {
  symbol: string;
  usd: number;
  chainSk: string;
  venueSk: string;
  reasonSk: string;
  nyseSk: string;
  badgesSk: string;
  core: boolean;
  capNoteSk: string | null;
}

export interface RwaPlanInput {
  tokens: readonly RwaToken[];
  /** live prices (Jupiter) by symbol; falls back to the file snapshot */
  livePx: Record<string, number>;
  macro: RwaMacroFile | null;
  budgetUsd: number;
  nyseOpen: boolean;
  nyseMessageSk: string;
  positions: readonly StockPosition[];
  etf: EtfHoldingsFile | null;
  stockPartUsd: number;
  totalUsd: number;
  maxLines?: number;
}

export interface Ranked {
  t: RwaToken;
  v: RwaValuation;
  route: NonNullable<ReturnType<typeof bestRoute>>;
}

/** Spot-only, liquid, valued candidates; Core Akcie collapsed to its single best member. */
export function rankRwa(tokens: readonly RwaToken[], livePx: Record<string, number>, macro: RwaMacroFile | null): Ranked[] {
  const all: Ranked[] = [];
  for (const t of tokens) {
    const route = bestRoute(t);
    if (!route || route.liquidityUsd < MIN_LIQUIDITY_USD || route.volume24hUsd < MIN_VOLUME_24H_USD) continue;
    const px = livePx[t.symbol] ?? t.priceUsd;
    const v = valueRwa(t, px, macro);
    if (v.score <= 0) continue;
    all.push({ t, v, route });
  }
  const core = all.filter((r) => (CORE_AKCIE as readonly string[]).includes(r.t.symbol));
  // efficiency tie-break: deeper pool and accumulating share class win
  const eff = (r: Ranked) => r.v.score + Math.log10(Math.max(1, r.route.liquidityUsd)) + (r.t.dividends === 'ACCUMULATING' ? 1 : 0);
  const bestCore = core.sort((a, b) => eff(b) - eff(a))[0];
  return [...all.filter((r) => !(CORE_AKCIE as readonly string[]).includes(r.t.symbol)), ...(bestCore ? [bestCore] : [])].sort((a, b) => b.v.score - a.v.score);
}

export function bestMos(ranked: readonly Ranked[]): number | null {
  const m = ranked.map((r) => r.v.mosPct).filter((x): x is number => x !== null);
  return m.length ? Math.max(...m) : null;
}

/** Splits the RWA budget across the top candidates (score-weighted), applying the Single-Company Cap. */
export function planRwaBuys(i: RwaPlanInput): RwaBuyLine[] {
  if (!(i.budgetUsd >= MIN_BUY_USD)) return [];
  const ranked = rankRwa(i.tokens, i.livePx, i.macro);
  if (ranked.length === 0) return [];
  // Phase 8.5 min-buy: budget < 2 × $20 → the whole amount to #1; otherwise top candidates, proportional to score,
  // and every piece below $20 merged into #1.
  const top = ranked.slice(0, i.maxLines ?? 3);
  const alloc = allocateWithMinBuy(i.budgetUsd, top.map((r) => ({ symbol: r.t.symbol, weightUsd: r.v.score })));
  const lines: RwaBuyLine[] = [];
  const positions = [...i.positions];
  let stock = i.stockPartUsd;
  let total = i.totalUsd;
  let carry = 0;
  alloc.forEach((al) => {
    const r = ranked.find((x) => x.t.symbol === al.symbol)!;
    let want = al.usd + carry;
    carry = 0;
    let coreNote: string | null = null;
    if (isCore(r.t.symbol) && stock + want >= CAP_MIN_STOCK_USD) {
      const coreHeld = positions.filter((p) => isCore(p.symbol)).reduce((a, p) => a + p.usd, 0);
      const room = Math.max(0, (CORE_AKCIE_CAP_OF_STOCKS * stock - coreHeld) / (1 - CORE_AKCIE_CAP_OF_STOCKS));
      if (want > room) {
        coreNote = `Strop Core Akcie (≤ 50 % akcií) → nákup znížený na $${room.toFixed(2)}.`;
        carry = want - room;
        want = room;
      }
    }
    const cap = capBuy({ symbol: r.t.symbol, usd: want }, positions, i.etf, stock, total);
    carry += want - cap.allowedUsd;
    const allowed = Math.floor(cap.allowedUsd * 100) / 100;
    if (!(allowed > 0)) return;
    positions.push({ symbol: r.t.symbol, usd: allowed });
    stock += allowed;
    total += allowed;
    lines.push({
      symbol: r.t.symbol,
      usd: allowed,
      chainSk: r.route.chainSk,
      venueSk: r.route.venueSk,
      reasonSk: r.v.reasonSk,
      nyseSk: i.nyseOpen ? 'NYSE otvorená ✓' : 'NYSE zatvorená',
      badgesSk: badgesSk(r.t),
      core: isCore(r.t.symbol),
      capNoteSk: cap.noteSk ?? coreNote,
    });
  });
  return lines;
}
