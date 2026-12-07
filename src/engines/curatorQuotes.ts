// Phase 2 — live quotes from PUBLIC keyless endpoints (no CEX, no keys, read-only).
// CoW Swap · OpenOcean · KyberSwap · Jumper (LI.FI) · Jupiter · Hyperliquid order book.
// 1inch and Matcha (0x) need an API key → they are whitelisted but never listed without a live quote.
// Any venue that fails or does not support the pair simply returns null (never shown).

import { USDC, getNetwork, type NetworkId, type RouteQuote } from './curatorEngine';

const DUMMY_FROM = '0x0000000000000000000000000000000000000001'; // quote-only, no wallet, nothing is signed
const SOL_DUMMY_FROM = '11111111111111111111111111111111';
const TIMEOUT_MS = 10_000;

async function getJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const n = (v: unknown): number => {
  const x = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(x) ? x : NaN;
};
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const impact = (inUsd: number, outUsd: number, feeUsd: number) => r4(Math.max(0, ((inUsd - feeUsd - outUsd) / inUsd) * 100));

export interface QuoteRequest {
  network: NetworkId;
  outAddress: string;
  outDecimals: number;
  inUsd: number;
  /** live reference price of the output token (USD) */
  outPriceUsd: number;
  /** live native gas token price (USD) for EVM gas → USD */
  nativePriceUsd: number | null;
  hlSymbol?: string;
  /** SELL leg (e.g. removal → USDC): input token + exact units; default input = USDC worth `inUsd` */
  inToken?: { address: string; decimals: number; units: number };
}

const units = (raw: unknown, dec: number) => n(raw) / 10 ** dec;
const inRaw = (amount: number, dec: number) => BigInt(Math.floor(amount * 10 ** Math.min(dec, 6))) * 10n ** BigInt(Math.max(0, dec - 6));

// ── Parsers (pure, unit-tested) ───────────────────────────────────────────────

export function parseCow(j: { quote?: { buyAmount?: string; feeAmount?: string } } | null, q: QuoteRequest, inDec: number): RouteQuote | null {
  if (!j?.quote?.buyAmount) return null;
  const out = units(j.quote.buyAmount, q.outDecimals);
  // network cost is paid in the sell token (gasless for the user) → USD at the input's unit price
  const inUnitUsd = q.inToken && q.inToken.units > 0 ? q.inUsd / q.inToken.units : 1;
  const fee = units(j.quote.feeAmount ?? '0', inDec) * inUnitUsd;
  if (!(out > 0)) return null;
  const outUsd = out * q.outPriceUsd;
  return { venue: 'cow', network: q.network, inUsd: q.inUsd, outUnits: out, outUsd, feeGasUsd: fee, impactPct: impact(q.inUsd, outUsd, fee), feeEstimated: false };
}

export function parseOpenOcean(j: { data?: { outAmount?: string; estimatedGas?: string | number; price_impact?: string } } | null, q: QuoteRequest, gasPriceGwei: number | null): RouteQuote | null {
  const d = j?.data;
  if (!d?.outAmount) return null;
  const out = units(d.outAmount, q.outDecimals);
  if (!(out > 0)) return null;
  const gasUsd = gasPriceGwei !== null && q.nativePriceUsd ? (n(d.estimatedGas) * gasPriceGwei * 1e-9) * q.nativePriceUsd : NaN;
  const outUsd = out * q.outPriceUsd;
  return { venue: 'openocean', network: q.network, inUsd: q.inUsd, outUnits: out, outUsd, feeGasUsd: Number.isFinite(gasUsd) ? gasUsd : 0, impactPct: impact(q.inUsd, outUsd, 0), feeEstimated: !Number.isFinite(gasUsd) };
}

export function parseKyber(j: { data?: { routeSummary?: { amountOut?: string; gasUsd?: string } } } | null, q: QuoteRequest): RouteQuote | null {
  const s = j?.data?.routeSummary;
  if (!s?.amountOut) return null;
  const out = units(s.amountOut, q.outDecimals);
  if (!(out > 0)) return null;
  const gas = n(s.gasUsd);
  const outUsd = out * q.outPriceUsd;
  return { venue: 'kyberswap', network: q.network, inUsd: q.inUsd, outUnits: out, outUsd, feeGasUsd: Number.isFinite(gas) ? gas : 0, impactPct: impact(q.inUsd, outUsd, 0), feeEstimated: !Number.isFinite(gas) };
}

export function parseLifi(
  j: { estimate?: { toAmount?: string; gasCosts?: Array<{ amountUSD?: string }>; feeCosts?: Array<{ amountUSD?: string; included?: boolean }> } } | null,
  q: QuoteRequest,
): RouteQuote | null {
  const e = j?.estimate;
  if (!e?.toAmount) return null;
  const out = units(e.toAmount, q.outDecimals);
  if (!(out > 0)) return null;
  const gas = (e.gasCosts ?? []).reduce((s, g) => s + (n(g.amountUSD) || 0), 0);
  const fee = (e.feeCosts ?? []).filter((f) => !f.included).reduce((s, f) => s + (n(f.amountUSD) || 0), 0);
  const outUsd = out * q.outPriceUsd;
  return { venue: 'jumper', network: q.network, inUsd: q.inUsd, outUnits: out, outUsd, feeGasUsd: gas + fee, impactPct: impact(q.inUsd, outUsd, 0), feeEstimated: false };
}

/** Solana base fee 5 000 lamports + typical priority ≈ 0.00002 SOL — labelled estimate. */
export const SOLANA_FEE_SOL_ESTIMATE = 0.00002;

export function parseJupiter(j: { outAmount?: string; priceImpactPct?: string } | null, q: QuoteRequest): RouteQuote | null {
  if (!j?.outAmount) return null;
  const out = units(j.outAmount, q.outDecimals);
  if (!(out > 0)) return null;
  const outUsd = out * q.outPriceUsd;
  const fee = q.nativePriceUsd ? SOLANA_FEE_SOL_ESTIMATE * q.nativePriceUsd : 0;
  const pi = n(j.priceImpactPct);
  return { venue: 'jupiter', network: 'SOLANA', inUsd: q.inUsd, outUnits: out, outUsd, feeGasUsd: fee, impactPct: Number.isFinite(pi) ? r4(pi * 100) : impact(q.inUsd, outUsd, 0), feeEstimated: true };
}

/** Hyperliquid spot base-tier taker fee (public fee schedule). */
export const HL_SPOT_TAKER_FEE = 0.0007;

/** Walks the ask side of a Hyperliquid spot L2 book for a USD-denominated buy. */
export function parseHyperliquidBook(book: { levels?: Array<Array<{ px: string; sz: string }>> } | null, q: QuoteRequest): RouteQuote | null {
  const asks = book?.levels?.[1];
  if (!asks?.length) return null;
  const best = n(asks[0].px);
  let usd = q.inUsd * (1 - HL_SPOT_TAKER_FEE);
  let out = 0;
  for (const l of asks) {
    const px = n(l.px), sz = n(l.sz);
    if (!(px > 0 && sz > 0)) continue;
    const take = Math.min(sz, usd / px);
    out += take;
    usd -= take * px;
    if (usd <= 1e-9) break;
  }
  if (usd > 1e-6 || !(out > 0)) return null; // book too thin → not a working route
  const avg = (q.inUsd * (1 - HL_SPOT_TAKER_FEE)) / out;
  return { venue: 'hyperliquid', network: 'HYPERLIQUID', inUsd: q.inUsd, outUnits: out, outUsd: out * q.outPriceUsd, feeGasUsd: q.inUsd * HL_SPOT_TAKER_FEE, impactPct: r4(((avg - best) / best) * 100), feeEstimated: false };
}

// ── Fetchers ──────────────────────────────────────────────────────────────────

async function evmGasPriceGwei(network: NetworkId): Promise<number | null> {
  const rpc = getNetwork(network)?.rpcUrl;
  if (!rpc) return null;
  const j = await getJson<{ result?: string }>(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_gasPrice', params: [] }),
  });
  const wei = j?.result ? Number(BigInt(j.result)) : NaN;
  return Number.isFinite(wei) ? wei / 1e9 : null;
}

async function hlCoinFor(symbol: string): Promise<string | null> {
  const meta = await getJson<{ tokens?: Array<{ name: string; index: number }>; universe?: Array<{ name: string; tokens: number[] }> }>('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'spotMeta' }),
  });
  const tok = meta?.tokens?.find((t) => t.name.toUpperCase() === symbol.toUpperCase());
  if (!tok) return null;
  const pair = meta?.universe?.find((u) => u.tokens[0] === tok.index && u.tokens[1] === 0);
  return pair?.name ?? null;
}

export async function fetchQuotes(q: QuoteRequest): Promise<RouteQuote[]> {
  const net = getNetwork(q.network);
  if (!net || !(q.inUsd > 0) || !(q.outPriceUsd > 0)) return [];
  const jobs: Array<Promise<RouteQuote | null>> = [];
  if (q.network === 'HYPERLIQUID' && q.hlSymbol && !q.inToken) {
    jobs.push(
      hlCoinFor(q.hlSymbol).then(async (coin) =>
        coin
          ? parseHyperliquidBook(
              await getJson('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'l2Book', coin }) }),
              q,
            )
          : null,
      ),
    );
  }
  const usdc = q.inToken ? { address: q.inToken.address, decimals: q.inToken.decimals } : USDC[q.network];
  const amtFor = (dec: number) => (q.inToken ? inRaw(q.inToken.units, dec) : inRaw(q.inUsd, dec)).toString();
  if (usdc && q.network === 'SOLANA') {
    const amt = amtFor(usdc.decimals);
    jobs.push(getJson(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${usdc.address}&outputMint=${q.outAddress}&amount=${amt}&slippageBps=50`).then((j) => parseJupiter(j as never, q)));
    if (net.lifiChainId)
      jobs.push(
        getJson(`https://li.quest/v1/quote?fromChain=${net.lifiChainId}&toChain=${net.lifiChainId}&fromToken=${usdc.address}&toToken=${q.outAddress}&fromAmount=${amt}&fromAddress=${SOL_DUMMY_FROM}`).then((j) => parseLifi(j as never, q)),
      );
  } else if (usdc && net.chainId) {
    const amt = amtFor(usdc.decimals);
    const ooAmount = q.inToken ? q.inToken.units : q.inUsd;
    const gasGwei = await evmGasPriceGwei(q.network);
    if (net.cowSlug)
      jobs.push(
        getJson(`https://api.cow.fi/${net.cowSlug}/api/v1/quote`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sellToken: usdc.address, buyToken: q.outAddress, from: DUMMY_FROM, kind: 'sell', sellAmountBeforeFee: amt, signingScheme: 'eip712', onchainOrder: false, partiallyFillable: false }),
        }).then((j) => parseCow(j as never, q, usdc.decimals)),
      );
    if (net.openOceanSlug && gasGwei !== null)
      jobs.push(
        getJson(`https://open-api.openocean.finance/v4/${net.openOceanSlug}/quote?inTokenAddress=${usdc.address}&outTokenAddress=${q.outAddress}&amount=${ooAmount}&gasPrice=${gasGwei}&slippage=0.5`).then((j) =>
          parseOpenOcean(j as never, q, gasGwei),
        ),
      );
    if (net.kyberSlug)
      jobs.push(getJson(`https://aggregator-api.kyberswap.com/${net.kyberSlug}/api/v1/routes?tokenIn=${usdc.address}&tokenOut=${q.outAddress}&amountIn=${amt}`).then((j) => parseKyber(j as never, q)));
    if (net.lifiChainId)
      jobs.push(
        getJson(`https://li.quest/v1/quote?fromChain=${net.lifiChainId}&toChain=${net.lifiChainId}&fromToken=${usdc.address}&toToken=${q.outAddress}&fromAmount=${amt}&fromAddress=${DUMMY_FROM}`).then((j) => parseLifi(j as never, q)),
      );
  }
  const settled = await Promise.allSettled(jobs);
  return settled.flatMap((s) => (s.status === 'fulfilled' && s.value ? [s.value] : []));
}

/** Live USD prices via DefiLlama coins API (keys like `arbitrum:0x…`, `coingecko:ethereum`). */
export async function fetchLlamaPrices(keys: readonly string[]): Promise<Record<string, number>> {
  if (keys.length === 0) return {};
  const j = await getJson<{ coins?: Record<string, { price?: number }> }>(`https://coins.llama.fi/prices/current/${keys.map(encodeURIComponent).join(',')}`);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(j?.coins ?? {})) if (typeof v.price === 'number' && v.price > 0) out[k] = v.price;
  return out;
}

export const NATIVE_PRICE_KEY: Record<string, string> = { ETH: 'coingecko:ethereum', BNB: 'coingecko:binancecoin', SOL: 'coingecko:solana', USDC: 'coingecko:usd-coin' };

export function priceKeyFor(network: NetworkId, address: string, hlSymbol?: string): string | null {
  if (network === 'HYPERLIQUID') return hlSymbol === 'HYPE' ? 'coingecko:hyperliquid' : null;
  const chain = getNetwork(network)?.llamaChain;
  return chain ? `${chain}:${address}` : null;
}

/** Live Solana token prices via Jupiter Price v3 (keyless); used when DefiLlama has no price. */
export async function fetchJupiterPrices(mints: readonly string[]): Promise<Record<string, { usdPrice: number; liquidity: number | null }>> {
  if (mints.length === 0) return {};
  const j = await getJson<Record<string, { usdPrice?: number; liquidity?: number }>>(`https://lite-api.jup.ag/price/v3?ids=${mints.join(',')}`);
  const out: Record<string, { usdPrice: number; liquidity: number | null }> = {};
  for (const [k, v] of Object.entries(j ?? {})) if (v && typeof v.usdPrice === 'number' && v.usdPrice > 0) out[k] = { usdPrice: v.usdPrice, liquidity: typeof v.liquidity === 'number' ? v.liquidity : null };
  return out;
}

/** Reference prices for route tokens: DefiLlama first, Jupiter for missing Solana mints. Key = priceKeyFor(). */
export async function fetchRefPrices(tokens: ReadonlyArray<{ network: NetworkId; address: string; hlSymbol?: string }>): Promise<Record<string, number>> {
  const keys = tokens.map((t) => priceKeyFor(t.network, t.address, t.hlSymbol)).filter((k): k is string => !!k);
  const px = await fetchLlamaPrices([...new Set([...keys, ...Object.values(NATIVE_PRICE_KEY)])]);
  const missingSol = tokens.filter((t) => t.network === 'SOLANA' && !px[`solana:${t.address}`]).map((t) => t.address);
  const jup = await fetchJupiterPrices(missingSol);
  for (const [m, v] of Object.entries(jup)) px[`solana:${m}`] = v.usdPrice;
  return px;
}

/** Token decimals from chain (EVM `decimals()` via public RPC) or Jupiter (Solana). null when unknown. */
export async function fetchTokenDecimals(network: NetworkId, address: string): Promise<number | null> {
  if (network === 'SOLANA') {
    const j = await getJson<Record<string, { decimals?: number }>>(`https://lite-api.jup.ag/price/v3?ids=${address}`);
    const d = j?.[address]?.decimals;
    return typeof d === 'number' ? d : null;
  }
  const rpc = getNetwork(network)?.rpcUrl;
  if (!rpc) return null;
  const j = await getJson<{ result?: string }>(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: address, data: '0x313ce567' }, 'latest'] }),
  });
  const d = j?.result && j.result !== '0x' ? Number(BigInt(j.result)) : NaN;
  return Number.isFinite(d) && d >= 0 && d <= 36 ? d : null;
}
