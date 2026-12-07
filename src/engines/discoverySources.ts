// Phase 2 — live discovery inputs from free public APIs (no keys):
//  · DefiLlama  /overview/fees?dataType=dailyHoldersRevenue + /lite/protocols2  (owner earnings, gecko ids)
//  · CoinGecko  /coins/markets + /coins/{id} (price, mcap, FDV, ATH, 30d/1y, contract platforms)
//  · Jupiter    price v3 (xStocks price + liquidity), Yahoo via existing market-proxy (5Y closes)
//  · GoPlus     token_security (EVM)   · RugCheck  report/summary (Solana)
// Every missing value stays null — nothing is invented.

import { ADVISOR_ASSETS } from '@/lib/advisorAssets';
import { fetchYahooViaProxy } from '@/lib/advisorMarketSync';
import { chooseNetwork, getNetwork, type NetworkId } from './curatorEngine';
import { fetchJupiterPrices } from './curatorQuotes';
import { parseGoPlus, parseRugCheck, type DiscoveryCandidate, type SecurityReport } from './discoveryEngine';

const TIMEOUT_MS = 20_000;
async function getJson<T>(url: string): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const KNOWN = new Set(ADVISOR_ASSETS.map((a) => a.symbol.toUpperCase()).concat(['WBTC', 'ETH', 'STETH', 'USDC', 'USDT', 'DAI', 'USDS']));
const MIN_OWNER_EARNINGS = 5_000_000;
const MAX_CRYPTO = 25;

interface FeeRow {
  defillamaId?: string;
  total30d?: number | null;
  total1y?: number | null;
  category?: string;
}
interface LiteProto {
  defillamaId?: string;
  geckoId?: string | null;
  parentProtocol?: string | null;
  name?: string;
}
interface ParentProto {
  id: string;
  gecko_id?: string | null;
}
interface CgMarket {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  fully_diluted_valuation: number | null;
  total_volume: number | null;
  ath_change_percentage: number | null;
  price_change_percentage_30d_in_currency?: number | null;
  price_change_percentage_1y_in_currency?: number | null;
}

/** Aggregates trailing holders revenue per CoinGecko id (child protocol or its parent). Pure. */
export function aggregateOwnerEarnings(fees: readonly FeeRow[], lite: { protocols?: LiteProto[]; parentProtocols?: ParentProto[] }) {
  const parents = new Map((lite.parentProtocols ?? []).map((p) => [p.id, p.gecko_id ?? null]));
  const byLlama = new Map((lite.protocols ?? []).map((p) => [String(p.defillamaId), p]));
  const agg = new Map<string, { e1y: number; e30: number }>();
  for (const f of fees) {
    if (f.category === 'Stablecoin Issuer' || f.category === 'Chain') continue;
    const p = byLlama.get(String(f.defillamaId));
    const gecko = p?.geckoId || (p?.parentProtocol ? parents.get(p.parentProtocol) : null);
    if (!gecko) continue;
    const a = agg.get(gecko) ?? { e1y: 0, e30: 0 };
    a.e1y += f.total1y ?? 0;
    a.e30 += f.total30d ?? 0;
    agg.set(gecko, a);
  }
  return [...agg.entries()]
    .map(([geckoId, a]) => {
      const annual30 = (a.e30 * 365) / 30;
      const ownerEarningsUsd = a.e1y > 0 ? a.e1y : annual30;
      const growth = a.e1y > 0 ? (annual30 / a.e1y - 1) * 100 : null;
      return { geckoId, ownerEarningsUsd, earningsGrowthPct: growth };
    })
    .filter((x) => x.ownerEarningsUsd >= MIN_OWNER_EARNINGS)
    .sort((a, b) => b.ownerEarningsUsd - a.ownerEarningsUsd);
}

const PLATFORM_NET: Record<string, NetworkId> = {
  'arbitrum-one': 'ARBITRUM',
  base: 'BASE',
  'binance-smart-chain': 'BNB',
  solana: 'SOLANA',
  'optimistic-ethereum': 'OPTIMISM',
  'polygon-pos': 'POLYGON',
  avalanche: 'AVALANCHE',
  ethereum: 'ETHEREUM',
};

export async function fetchCryptoCandidates(): Promise<DiscoveryCandidate[]> {
  const [fees, lite] = await Promise.all([
    getJson<{ protocols?: FeeRow[] }>('https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true&dataType=dailyHoldersRevenue'),
    getJson<{ protocols?: LiteProto[]; parentProtocols?: ParentProto[] }>('https://api.llama.fi/lite/protocols2'),
  ]);
  if (!fees?.protocols || !lite) return [];
  const earnings = aggregateOwnerEarnings(fees.protocols, lite).slice(0, 60);
  if (earnings.length === 0) return [];
  const markets = await getJson<CgMarket[]>(
    `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${earnings.map((e) => e.geckoId).join(',')}&price_change_percentage=30d,1y&per_page=100`,
  );
  if (!Array.isArray(markets)) return [];
  const eBy = new Map(earnings.map((e) => [e.geckoId, e]));
  const picked = markets
    .filter((m) => m.current_price && m.market_cap && !KNOWN.has(m.symbol.toUpperCase()))
    .sort((a, b) => (eBy.get(b.id)!.ownerEarningsUsd / b.market_cap!) - (eBy.get(a.id)!.ownerEarningsUsd / a.market_cap!))
    .slice(0, MAX_CRYPTO);
  const out: DiscoveryCandidate[] = [];
  for (const m of picked) {
    const e = eBy.get(m.id)!;
    out.push({
      id: `cg:${m.id}`,
      symbol: m.symbol.toUpperCase(),
      name: m.name,
      assetClass: 'CRYPTO',
      network: 'ETHEREUM', // resolved below for shortlisted candidates (contract platforms)
      address: null,
      priceUsd: m.current_price,
      marketCapUsd: m.market_cap,
      fdvUsd: m.fully_diluted_valuation,
      liquidityUsd: null,
      volume24hUsd: m.total_volume,
      ownerEarningsUsd: e.ownerEarningsUsd,
      earningsGrowthPct: e.earningsGrowthPct,
      trendValueUsd: null,
      athChangePct: m.ath_change_percentage,
      change30dPct: m.price_change_percentage_30d_in_currency ?? null,
      change1yPct: m.price_change_percentage_1y_in_currency ?? null,
      source: 'DefiLlama + CoinGecko',
      geckoId: m.id,
    });
  }
  return out;
}

/** Resolve the contract + network (consolidation rule) for a shortlisted crypto candidate. */
export async function resolveCryptoContract(c: DiscoveryCandidate, usedNetworks: ReadonlySet<NetworkId>): Promise<DiscoveryCandidate> {
  if (c.address || !c.id.startsWith('cg:')) return c;
  const j = await getJson<{ platforms?: Record<string, string | null> }>(
    `https://api.coingecko.com/api/v3/coins/${c.id.slice(3)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
  );
  const avail = Object.entries(j?.platforms ?? {})
    .filter(([k, v]) => PLATFORM_NET[k] && v)
    .map(([k, v]) => ({ network: PLATFORM_NET[k], address: v as string, liquidityUsd: null }));
  const choice = chooseNetwork(avail, usedNetworks);
  const hit = avail.find((a) => a.network === choice.network);
  return hit ? { ...c, network: hit.network, address: hit.address, id: `${hit.network}:${hit.address.toLowerCase()}` } : c;
}

/** Tokenized stocks / ETFs / commodities (xStocks on Solana). Mints are identifiers, not market data. */
export const TRADFI_UNIVERSE: ReadonlyArray<{ symbol: string; name: string; yahoo: string; mint: string; assetClass: DiscoveryCandidate['assetClass'] }> = [
  { symbol: 'AAPLx', name: 'Apple xStock', yahoo: 'AAPL', mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', assetClass: 'TOKENIZED_STOCK' },
  { symbol: 'MSFTx', name: 'Microsoft xStock', yahoo: 'MSFT', mint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', assetClass: 'TOKENIZED_STOCK' },
  { symbol: 'TSLAx', name: 'Tesla xStock', yahoo: 'TSLA', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', assetClass: 'TOKENIZED_STOCK' },
  // Phase 3 — verified on-chain: same Backed mint authority (7pt9tkct…) as SPYx/AAPLx and Token-2022
  // metadata URI on the issuer domain xstocks-metadata.backed.fi; live Solana DEX liquidity (DexScreener).
  { symbol: 'GOOGLx', name: 'Alphabet xStock', yahoo: 'GOOGL', mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', assetClass: 'TOKENIZED_STOCK' },
  { symbol: 'AMZNx', name: 'Amazon xStock', yahoo: 'AMZN', mint: 'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg', assetClass: 'TOKENIZED_STOCK' },
  { symbol: 'NVDAx', name: 'NVIDIA xStock', yahoo: 'NVDA', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', assetClass: 'TOKENIZED_STOCK' },
  { symbol: 'METAx', name: 'Meta xStock', yahoo: 'META', mint: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu', assetClass: 'TOKENIZED_STOCK' },
];

/** DexScreener fallback (keyless): price of the deepest Solana pool + summed liquidity. */
async function dexScreenerSolana(mint: string): Promise<{ usdPrice: number; liquidity: number | null } | null> {
  const j = await getJson<{ pairs?: Array<{ chainId?: string; priceUsd?: string; liquidity?: { usd?: number } }> | null }>(`https://api.dexscreener.com/latest/dex/tokens/${mint}`);
  const pairs = (j?.pairs ?? []).filter((p) => p.chainId === 'solana' && Number(p.priceUsd) > 0);
  if (pairs.length === 0) return null;
  pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const liq = pairs.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
  return { usdPrice: Number(pairs[0].priceUsd), liquidity: liq > 0 ? Math.round(liq) : null };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};

export interface SecFundamentalsFile {
  source: string;
  generatedAt: string;
  tickers: Record<string, { epsTtm: number | null; roePct: number | null; epsGrowth5yPct: number | null; epsPeriodEnd: string | null }>;
}
/** Filed numbers older than this are treated as unavailable → `Fallback: 5R medián ceny`. */
export const SEC_FUNDAMENTALS_MAX_AGE_DAYS = 200;
const SEC_FILE_PATH = 'public/fundamentals/xstocks.json';
const SEC_FILE_RAW = `https://raw.githubusercontent.com/Simro0987/buy-simple-dca/main/${SEC_FILE_PATH}`;

export function usableSecFundamentals(f: SecFundamentalsFile | null, now = Date.now()): SecFundamentalsFile | null {
  if (!f || typeof f !== 'object' || !f.tickers || typeof f.generatedAt !== 'string') return null;
  const age = (now - Date.parse(f.generatedAt)) / 86400000;
  return Number.isFinite(age) && age >= 0 && age <= SEC_FUNDAMENTALS_MAX_AGE_DAYS ? f : null;
}

/**
 * Phase 7 — real EPS/ROE (SEC EDGAR XBRL, refreshed weekly by .github/workflows/sec-fundamentals.yml).
 * Yahoo quoteSummary needs a crumb + cookie (401 from browsers) and market-proxy (Supabase) is left untouched,
 * so the keyless SEC file is read from the public repo (CORS *) with the bundled copy as a second source.
 */
export async function fetchSecFundamentals(): Promise<SecFundamentalsFile | null> {
  return usableSecFundamentals(await getJson<SecFundamentalsFile>(SEC_FILE_RAW)) ?? usableSecFundamentals(await getJson<SecFundamentalsFile>('/fundamentals/xstocks.json'));
}

export async function fetchTradFiCandidates(): Promise<DiscoveryCandidate[]> {
  const [prices, sec] = await Promise.all([fetchJupiterPrices(TRADFI_UNIVERSE.map((t) => t.mint)), fetchSecFundamentals().catch(() => null)]);
  const out: DiscoveryCandidate[] = [];
  for (const t of TRADFI_UNIVERSE) {
    const p = prices[t.mint] ?? (await dexScreenerSolana(t.mint));
    if (!p) continue; // no live price → not scanned (never invented)
    const candles = await fetchYahooViaProxy(t.yahoo).catch(() => null);
    const closes = candles?.map((c) => c.close) ?? [];
    const last = closes.at(-1) ?? null;
    const at = (daysBack: number) => (closes.length > daysBack ? closes[closes.length - 1 - daysBack] : null);
    const ch = (prev: number | null) => (prev && last ? ((last / prev - 1) * 100) : null);
    const ath = closes.length ? Math.max(...closes) : null;
    out.push({
      id: `SOLANA:${t.mint.toLowerCase()}`,
      symbol: t.symbol,
      name: t.name,
      assetClass: t.assetClass,
      network: 'SOLANA',
      address: t.mint,
      priceUsd: p.usdPrice,
      marketCapUsd: null,
      fdvUsd: null,
      liquidityUsd: p.liquidity,
      volume24hUsd: null,
      ownerEarningsUsd: null,
      earningsGrowthPct: null,
      trendValueUsd: closes.length >= 250 ? median(closes) : null,
      ...(t.assetClass === 'TOKENIZED_STOCK' && sec?.tickers?.[t.yahoo]
        ? { epsTtm: sec.tickers[t.yahoo].epsTtm, roePct: sec.tickers[t.yahoo].roePct, epsGrowth5yPct: sec.tickers[t.yahoo].epsGrowth5yPct }
        : {}),
      athChangePct: ath && last ? (last / ath - 1) * 100 : null,
      change30dPct: ch(at(21)),
      change1yPct: ch(at(252)),
      source: `${prices[t.mint] ? 'Jupiter' : 'DexScreener'} + ${t.assetClass === 'TOKENIZED_STOCK' && sec?.tickers?.[t.yahoo]?.epsTtm != null ? 'SEC EDGAR (TTM)' : 'Yahoo (5R)'}`,
    });
  }
  return out;
}

/** Live DEX liquidity (DexScreener, keyless): sum of the token's pools on its network. */
const DEXSCREENER_CHAIN: Partial<Record<NetworkId, string>> = { ARBITRUM: 'arbitrum', BASE: 'base', BNB: 'bsc', SOLANA: 'solana', OPTIMISM: 'optimism', POLYGON: 'polygon', AVALANCHE: 'avalanche', ETHEREUM: 'ethereum' };
export async function fetchDexLiquidityUsd(network: NetworkId, address: string): Promise<number | null> {
  const chain = DEXSCREENER_CHAIN[network];
  if (!chain) return null;
  const j = await getJson<{ pairs?: Array<{ chainId?: string; liquidity?: { usd?: number } }> | null }>(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  if (!j?.pairs) return null;
  const sum = j.pairs.filter((p) => p.chainId === chain).reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
  return sum > 0 ? Math.round(sum) : null;
}

/** Mandatory security check. EVM → GoPlus, Solana → RugCheck (+ Jupiter liquidity). */
export async function fetchSecurity(c: DiscoveryCandidate): Promise<SecurityReport> {
  if (!c.address) return { status: 'UNKNOWN', flags: ['Chýba adresa kontraktu'], source: 'n/a', liquidityUsd: null };
  if (c.network === 'SOLANA') {
    const [rc, px] = await Promise.all([
      getJson<Record<string, unknown>>(`https://api.rugcheck.xyz/v1/tokens/${c.address}/report/summary`),
      c.liquidityUsd === null ? fetchJupiterPrices([c.address]) : Promise.resolve({} as Record<string, { liquidity: number | null }>),
    ]);
    const issuer = c.assetClass !== 'CRYPTO' && c.address.startsWith('Xs');
    const rep = parseRugCheck(rc, { issuerTokenized: issuer });
    const dexLiq = c.liquidityUsd ?? px[c.address]?.liquidity ?? (await fetchDexLiquidityUsd('SOLANA', c.address));
    return { ...rep, liquidityUsd: dexLiq ?? null };
  }
  const chainId = getNetwork(c.network)?.goplusChainId;
  if (!chainId) return { status: 'UNKNOWN', flags: ['Sieť bez GoPlus'], source: 'n/a', liquidityUsd: null };
  const j = await getJson<{ result?: Record<string, Record<string, unknown>> }>(
    `https://api.gopluslabs.io/api/v1/token_security/${chainId}?contract_addresses=${c.address}`,
  );
  const rep = parseGoPlus(j?.result?.[c.address.toLowerCase()] ?? null);
  const dexLiq = await fetchDexLiquidityUsd(c.network, c.address);
  return { ...rep, liquidityUsd: dexLiq ?? rep.liquidityUsd };
}
