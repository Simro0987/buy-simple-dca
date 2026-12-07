// Phase 5 — ONE multi-asset portfolio (Krypto + Akcie & ETF + Komodity + Rezerva sUSDS).
// Pure aggregation over the existing engines' outputs (rotationEngine DCA rows, vaultEngine 80/20 rows,
// Auto-Sync dynamic positions, wallet-discovered tokens). Nothing here is hardcoded market data.
// The 80/20 Trezor + Snowball rules stay in vaultEngine / snowball — this only changes how they are SHOWN.
import type { AssetCategory } from '@/lib/advisorAssets';

export type UnifiedClass = 'CORE_BTC' | 'CRYPTO_ALT' | 'STOCKS_ETF' | 'COMMODITY' | 'RESERVE';
export type UnifiedRole = 'CORE' | 'SATELIT' | 'HIGH-BETA' | 'PROXY' | 'STABILITA' | 'CORE AKCIE' | 'MUNÍCIA' | 'Z PEŇAŽENKY';
/** Phase 8: BRK.Bx + SPYx / bCSPX = one "Core Akcie" category (separate positions, one cap). */
export const CORE_AKCIE_SYMBOLS = new Set(['SPYx', 'bCSPX', 'BRK.Bx']);
export type UnifiedFilter = 'ALL' | 'CRYPTO' | 'STOCKS' | 'COMMODITY' | 'RESERVE';

export const UNIFIED_FILTERS: ReadonlyArray<{ key: UnifiedFilter; labelSk: string }> = [
  { key: 'ALL', labelSk: 'Všetko' },
  { key: 'CRYPTO', labelSk: 'Krypto' },
  { key: 'STOCKS', labelSk: 'Akcie & ETF' },
  { key: 'COMMODITY', labelSk: 'Komodity' },
  { key: 'RESERVE', labelSk: 'Rezerva' },
];

export const UNIFIED_CLASSES: ReadonlyArray<{ key: UnifiedClass; labelSk: string; color: string }> = [
  { key: 'CORE_BTC', labelSk: 'Core BTC', color: '#F7931A' },
  { key: 'CRYPTO_ALT', labelSk: 'Krypto Altcoiny', color: '#38BDF8' },
  { key: 'STOCKS_ETF', labelSk: 'Akcie & ETF', color: '#A855F7' },
  { key: 'COMMODITY', labelSk: 'Komodity', color: '#EAB308' },
  { key: 'RESERVE', labelSk: 'Rezerva sUSDS', color: '#10B981' },
];

export interface StateLayers {
  free: number;
  staked: number;
  collateral: number;
  debt: number;
  /** debt in USDC (primary display) */
  debtUsd: number;
  net: number;
}

export interface UnifiedPosition {
  id: string;
  symbol: string;
  name: string;
  assetClass: UnifiedClass;
  role: UnifiedRole;
  network: string | null;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  avgCostUsd: number | null;
  pnlPct: number | null;
  /** counts into the 100 % BTC Benchmark (Alfa) — crypto DCA part only */
  inBtcBenchmark: boolean;
  source: 'DCA' | 'VAULT' | 'AUTO_SYNC' | 'WALLET';
  layers: StateLayers;
}

export interface DcaRowLike {
  asset: { symbol: string; name: string; category: AssetCategory; network?: string };
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  avgCostUsd: number | null;
  pnlUsdPct: number | null;
}
export interface VaultRowLike {
  symbol: 'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx';
  nameSk: string;
  network: string;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
}
export interface DynamicPositionLike {
  id: string;
  symbol: string;
  name: string;
  assetClass: 'CRYPTO' | 'TOKENIZED_STOCK' | 'TOKENIZED_ETF' | 'TOKENIZED_COMMODITY';
  network: string;
  address: string | null;
  category: AssetCategory;
  wacbUsd: number;
  quantity: number;
  lastPriceUsd: number;
}
export interface WalletTokenLike {
  key: string;
  symbol: string;
  name: string;
  network: string;
  mintOrAddress: string;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
  avgBuyPriceUsd: number;
}
export interface LayerContext {
  btcPriceUsd: number;
  coldStorageBtc: number;
  arbWbtc: number;
  defiDebtUsdc: number;
  leveragePositions: Partial<Record<'wstETH' | 'JitoSOL', { collateralQty: number; debtUsd: number }>>;
  /** Phase 7 — live aArbWstETH supply (Aave V3 on-chain); counted even when the ledger lags behind */
  aaveSupplyWstEth?: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const pos0 = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/** Voľné + Stakované + Kolaterál − Dlh = Čistá pozícia (units of the asset; debt converted at live price). */
export function stateLayersFor(symbol: string, qty: number, priceUsd: number, ctx: LayerContext): StateLayers {
  if (symbol === 'BTC') {
    const debt = ctx.btcPriceUsd > 0 ? ctx.defiDebtUsdc / ctx.btcPriceUsd : 0;
    const free = pos0(ctx.coldStorageBtc);
    const collateral = pos0(ctx.arbWbtc);
    return { free, staked: 0, collateral, debt, debtUsd: pos0(ctx.defiDebtUsdc), net: free + collateral - debt };
  }
  const lk = symbol === 'wstETH' ? 'wstETH' : symbol === 'SOL' ? 'JitoSOL' : null;
  const lp = lk ? ctx.leveragePositions[lk] : undefined;
  const collateral = Math.min(qty, pos0(lp?.collateralQty ?? 0));
  const debt = lp && priceUsd > 0 ? pos0(lp.debtUsd) / priceUsd : 0;
  const isYieldBearing = symbol === 'wstETH' || symbol === 'sUSDS';
  const rest = Math.max(0, qty - collateral);
  const free = isYieldBearing ? 0 : rest;
  const staked = isYieldBearing ? rest : 0;
  return { free, staked, collateral, debt, debtUsd: lp ? pos0(lp.debtUsd) : 0, net: free + staked + collateral - debt };
}

function dcaClassRole(category: AssetCategory, symbol: string): { assetClass: UnifiedClass; role: UnifiedRole } {
  if (category === 'CORE') return { assetClass: 'CORE_BTC', role: 'CORE' };
  // MSTRx / BMNR are BTC-proxy tokenized equities: shown under Akcie & ETF, still inside the crypto DCA benchmark
  if (category === 'PROXY') return { assetClass: /x$/.test(symbol) || symbol === 'BMNR' ? 'STOCKS_ETF' : 'CRYPTO_ALT', role: 'PROXY' };
  if (category === 'SATELLITE') return { assetClass: 'CRYPTO_ALT', role: 'SATELIT' };
  return { assetClass: 'CRYPTO_ALT', role: 'HIGH-BETA' };
}

const VAULT_MAP: Record<VaultRowLike['symbol'], { assetClass: UnifiedClass; role: UnifiedRole }> = {
  sUSDS: { assetClass: 'RESERVE', role: 'MUNÍCIA' },
  GLDx: { assetClass: 'COMMODITY', role: 'MUNÍCIA' },
  SPYx: { assetClass: 'STOCKS_ETF', role: 'CORE AKCIE' },
  'BRK.Bx': { assetClass: 'STOCKS_ETF', role: 'CORE AKCIE' },
};

/** Auto-Sync (Watchlist) asset → category of the single list. */
export function dynamicClassRole(p: Pick<DynamicPositionLike, 'assetClass' | 'category'> & { symbol?: string }): { assetClass: UnifiedClass; role: UnifiedRole } {
  const role: UnifiedRole = p.symbol && CORE_AKCIE_SYMBOLS.has(p.symbol) ? 'CORE AKCIE' :
    p.category === 'VAULT_PERMANENT' ? 'STABILITA' : p.category === 'VAULT_AMMO' ? 'MUNÍCIA' : p.category === 'PROXY' ? 'PROXY' : p.category === 'SATELLITE' ? 'SATELIT' : p.category === 'CORE' ? 'CORE' : 'HIGH-BETA';
  if (p.assetClass === 'TOKENIZED_STOCK' || p.assetClass === 'TOKENIZED_ETF') return { assetClass: 'STOCKS_ETF', role };
  if (p.assetClass === 'TOKENIZED_COMMODITY') return { assetClass: 'COMMODITY', role };
  return { assetClass: 'CRYPTO_ALT', role };
}

const sameToken = (p: DynamicPositionLike, t: WalletTokenLike) =>
  p.address ? t.mintOrAddress.toLowerCase() === p.address.toLowerCase() : t.symbol.toUpperCase() === p.symbol.toUpperCase();

export function buildUnifiedPositions(input: {
  dcaHoldings: readonly DcaRowLike[];
  vaultHoldings: readonly VaultRowLike[];
  dynamicPositions: readonly DynamicPositionLike[];
  walletTokens: readonly WalletTokenLike[];
  ctx: LayerContext;
}): UnifiedPosition[] {
  const out: UnifiedPosition[] = [];
  for (const h0 of input.dcaHoldings) {
    const supplied = h0.asset.symbol === 'wstETH' ? pos0(input.ctx.aaveSupplyWstEth ?? 0) : 0;
    const h = supplied > h0.quantity ? { ...h0, quantity: supplied, valueUsd: supplied * h0.priceUsd } : h0;
    if (!(h.quantity > 0 || h.valueUsd > 0.01)) continue;
    const sym = h.asset.symbol;
    out.push({
      id: `dca:${sym}`,
      symbol: sym,
      name: h.asset.name,
      ...dcaClassRole(h.asset.category, sym),
      network: h.asset.network ?? null,
      quantity: h.quantity,
      priceUsd: h.priceUsd,
      valueUsd: pos0(h.valueUsd),
      avgCostUsd: h.avgCostUsd,
      pnlPct: h.pnlUsdPct,
      inBtcBenchmark: true,
      source: 'DCA',
      layers: stateLayersFor(sym, h.quantity, h.priceUsd, input.ctx),
    });
  }
  for (const v of input.vaultHoldings) {
    if (!(v.quantity > 0)) continue;
    out.push({
      id: `vault:${v.symbol}`,
      symbol: v.symbol,
      name: v.nameSk,
      ...VAULT_MAP[v.symbol],
      network: v.network,
      quantity: v.quantity,
      priceUsd: v.priceUsd,
      valueUsd: pos0(v.valueUsd),
      avgCostUsd: null,
      pnlPct: null,
      inBtcBenchmark: false,
      source: 'VAULT',
      layers: stateLayersFor(v.symbol, v.quantity, v.priceUsd, input.ctx),
    });
  }
  // Wallet tokens: Auto-Sync positions are a subset of them → enrich, never double count.
  const usedDyn = new Set<string>();
  for (const t of input.walletTokens) {
    if (!(t.valueUsd >= 1)) continue;
    const dyn = input.dynamicPositions.find((p) => sameToken(p, t));
    if (dyn) usedDyn.add(dyn.id);
    const cr = dyn ? dynamicClassRole(dyn) : { assetClass: 'CRYPTO_ALT' as UnifiedClass, role: 'Z PEŇAŽENKY' as UnifiedRole };
    const avg = dyn?.wacbUsd || t.avgBuyPriceUsd || null;
    out.push({
      id: dyn ? `sync:${dyn.id}` : `wallet:${t.key}`,
      symbol: t.symbol,
      name: dyn?.name ?? t.name,
      ...cr,
      network: t.network,
      quantity: t.quantity,
      priceUsd: t.priceUsd,
      valueUsd: pos0(t.valueUsd),
      avgCostUsd: avg,
      pnlPct: avg && t.priceUsd > 0 ? r2(((t.priceUsd - avg) / avg) * 100) : null,
      inBtcBenchmark: false,
      source: dyn ? 'AUTO_SYNC' : 'WALLET',
      layers: { free: t.quantity, staked: 0, collateral: 0, debt: 0, debtUsd: 0, net: t.quantity },
    });
  }
  // Auto-Sync positions not (yet) seen in this wallet scan — still held per the journal (WACB + last price)
  for (const p of input.dynamicPositions) {
    if (usedDyn.has(p.id) || !(p.quantity > 0)) continue;
    const valueUsd = pos0(p.quantity * p.lastPriceUsd);
    if (valueUsd < 1) continue;
    out.push({
      id: `sync:${p.id}`,
      symbol: p.symbol,
      name: p.name,
      ...dynamicClassRole(p),
      network: p.network,
      quantity: p.quantity,
      priceUsd: p.lastPriceUsd,
      valueUsd,
      avgCostUsd: p.wacbUsd || null,
      pnlPct: p.wacbUsd > 0 ? r2(((p.lastPriceUsd - p.wacbUsd) / p.wacbUsd) * 100) : null,
      inBtcBenchmark: false,
      source: 'AUTO_SYNC',
      layers: { free: p.quantity, staked: 0, collateral: 0, debt: 0, debtUsd: 0, net: p.quantity },
    });
  }
  return out.sort((a, b) => b.valueUsd - a.valueUsd);
}

export interface UnifiedSummary {
  totalUsd: number;
  investedUsd: number;
  /** null when no cost basis is known (no BUY in the journal / no WACB) — never a fake +100 % */
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  realizedUsd: number;
  byClass: Array<{ key: UnifiedClass; labelSk: string; color: string; usd: number; pct: number }>;
  /** value base of the 100 % BTC Benchmark (Alfa): crypto DCA part only */
  benchmarkBaseUsd: number;
}

export function summarizeUnified(positions: readonly UnifiedPosition[], investedUsd: number, realizedUsd: number): UnifiedSummary {
  const totalUsd = r2(positions.reduce((s, p) => s + p.valueUsd, 0));
  const inv = pos0(investedUsd);
  const unrealizedPnlUsd = inv > 0 ? r2(totalUsd - inv) : null;
  const byClass = UNIFIED_CLASSES.map((c) => {
    const usd = r2(positions.filter((p) => p.assetClass === c.key).reduce((s, p) => s + p.valueUsd, 0));
    return { ...c, usd, pct: totalUsd > 0 ? Math.round((usd / totalUsd) * 1000) / 10 : 0 };
  });
  return {
    totalUsd,
    investedUsd: r2(inv),
    unrealizedPnlUsd,
    unrealizedPnlPct: inv > 0 && unrealizedPnlUsd !== null ? r2((unrealizedPnlUsd / inv) * 100) : null,
    realizedUsd: r2(realizedUsd),
    byClass,
    benchmarkBaseUsd: r2(positions.filter((p) => p.inBtcBenchmark).reduce((s, p) => s + p.valueUsd, 0)),
  };
}

export function filterUnified(positions: readonly UnifiedPosition[], f: UnifiedFilter): UnifiedPosition[] {
  if (f === 'ALL') return [...positions];
  if (f === 'CRYPTO') return positions.filter((p) => p.assetClass === 'CORE_BTC' || p.assetClass === 'CRYPTO_ALT');
  if (f === 'STOCKS') return positions.filter((p) => p.assetClass === 'STOCKS_ETF');
  if (f === 'COMMODITY') return positions.filter((p) => p.assetClass === 'COMMODITY');
  return positions.filter((p) => p.assetClass === 'RESERVE');
}

export const ROLE_BADGE_CLASS: Record<UnifiedRole, string> = {
  CORE: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  SATELIT: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  'HIGH-BETA': 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/35',
  PROXY: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
  STABILITA: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  'CORE AKCIE': 'bg-yellow-500/15 text-yellow-200 border-yellow-500/35',
  MUNÍCIA: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  'Z PEŇAŽENKY': 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
};

/** "Dlh: -$368 USDC (-0.0078 BTC)" — USDC first, token units in brackets. */
export function formatDebtLine(debtUsd: number, debtQty: number, symbol: string): string {
  if (!(debtUsd > 0)) return 'Dlh: $0 USDC';
  const usd = Math.round(debtUsd).toLocaleString('en-US');
  const q = debtQty >= 1 ? debtQty.toFixed(2) : debtQty.toFixed(Math.min(10, 1 - Math.floor(Math.log10(Math.max(debtQty, 1e-10))))).replace(/(\.\d*?[1-9])0+$/, '$1');
  return `Dlh: -$${usd} USDC (-${q} ${symbol})`;
}
