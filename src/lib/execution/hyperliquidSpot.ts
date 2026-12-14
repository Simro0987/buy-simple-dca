// Phase 9 — Hyperliquid L1 SPOT helpers: live spotMeta resolution, L2 book quotes, order wire + L1 action signing
// with a Hyperliquid Agent (API) wallet key. Agent wallets can trade but cannot withdraw.
// SPOT ONLY: asset id = 10 000 + spot index (resolved live from spotMeta); perp indexes are rejected.
import { encode as msgpackEncode } from '@msgpack/msgpack';
import { keccak256, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HL_SPOT_ASSET_OFFSET, assertHyperliquidSpotAsset } from './guards';

export const HL_API = 'https://api.hyperliquid.xyz';

/** App token → Hyperliquid spot base token (Unit assets). */
export const HL_BASE_FOR_TOKEN: Record<string, string> = {
  HYPE: 'HYPE',
  BTC: 'UBTC',
  WBTC: 'UBTC',
  wstETH: 'UETH',
  ETH: 'UETH',
  SOL: 'USOL',
  JitoSOL: 'USOL',
  PAXG: 'XAUT0',
  GLDx: 'XAUT0',
  gold: 'XAUT0',
};
export const HL_ALLOWED_BASES = ['HYPE', 'UBTC', 'UETH', 'USOL', 'XAUT0'] as const;

export interface HlSpotMarket {
  base: string;
  pair: string;
  spotIndex: number;
  assetId: number;
  szDecimals: number;
  coin: string; // l2Book coin ("@107" or "PURR/USDC")
}

type FetchLike = typeof fetch;

async function info<T>(body: unknown, f: FetchLike = fetch): Promise<T> {
  const r = await f(`${HL_API}/info`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Hyperliquid info ${r.status}`);
  return (await r.json()) as T;
}

interface SpotMeta {
  tokens: Array<{ name: string; index: number; szDecimals: number }>;
  universe: Array<{ name: string; index: number; tokens: number[] }>;
}

let metaCache: { at: number; markets: HlSpotMarket[] } | null = null;

/** Resolves the whitelisted spot markets live from spotMeta (USDC quote only). */
export async function fetchHlSpotMarkets(f: FetchLike = fetch): Promise<HlSpotMarket[]> {
  if (metaCache && Date.now() - metaCache.at < 10 * 60_000) return metaCache.markets;
  const meta = await info<SpotMeta>({ type: 'spotMeta' }, f);
  const byIdx = new Map(meta.tokens.map((t) => [t.index, t]));
  const out: HlSpotMarket[] = [];
  for (const u of meta.universe) {
    const base = byIdx.get(u.tokens[0]);
    const quote = byIdx.get(u.tokens[1]);
    if (!base || !quote || quote.name !== 'USDC') continue;
    if (!(HL_ALLOWED_BASES as readonly string[]).includes(base.name)) continue;
    const assetId = HL_SPOT_ASSET_OFFSET + u.index;
    assertHyperliquidSpotAsset(assetId);
    out.push({ base: base.name, pair: `${base.name}/USDC`, spotIndex: u.index, assetId, szDecimals: base.szDecimals, coin: u.name });
  }
  metaCache = { at: Date.now(), markets: out };
  return out;
}

export interface BookLevel {
  px: number;
  sz: number;
}
export async function fetchHlBook(coin: string, f: FetchLike = fetch): Promise<{ bids: BookLevel[]; asks: BookLevel[] }> {
  const j = await info<{ levels: [Array<{ px: string; sz: string }>, Array<{ px: string; sz: string }>] }>({ type: 'l2Book', coin }, f);
  const conv = (l: Array<{ px: string; sz: string }>) => l.map((x) => ({ px: Number(x.px), sz: Number(x.sz) })).filter((x) => x.px > 0);
  return { bids: conv(j.levels?.[0] ?? []), asks: conv(j.levels?.[1] ?? []) };
}

/** Walks the ask side for a USDC buy: average price, output, impact vs mid (%). */
export function simulateBuy(book: { bids: BookLevel[]; asks: BookLevel[] }, amountUsd: number): { avgPx: number; outQty: number; mid: number; impactPct: number } | null {
  const bid = book.bids[0]?.px;
  const ask = book.asks[0]?.px;
  if (!bid || !ask) return null;
  const mid = (bid + ask) / 2;
  let left = amountUsd;
  let qty = 0;
  for (const l of book.asks) {
    const lvlUsd = l.px * l.sz;
    const take = Math.min(left, lvlUsd);
    qty += take / l.px;
    left -= take;
    if (left <= 1e-9) break;
  }
  if (left > 1e-6 || qty <= 0) return null;
  const avgPx = amountUsd / qty;
  return { avgPx, outQty: qty, mid, impactPct: Math.max(0, ((avgPx - mid) / mid) * 100) };
}

/** Hyperliquid price formatting: ≤ 5 significant figures, ≤ (8 − szDecimals) decimals for spot. */
export function hlPriceStr(px: number, szDecimals: number): string {
  const sig = Number(px.toPrecision(5));
  const maxDec = Math.max(0, 8 - szDecimals);
  return trimNum(Number(sig.toFixed(maxDec)));
}
export function hlSizeStr(sz: number, szDecimals: number): string {
  const f = 10 ** szDecimals;
  return trimNum(Math.floor(sz * f + 1e-9) / f);
}
const trimNum = (n: number) => {
  let s = n.toFixed(10).replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
};

export interface HlOrderWire {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t: { limit: { tif: 'Gtc' | 'Ioc' } };
}

export function buildHlSpotOrderAction(o: { assetId: number; isBuy: boolean; price: string; size: string; tif: 'Gtc' | 'Ioc' }) {
  assertHyperliquidSpotAsset(o.assetId);
  const wire: HlOrderWire = { a: o.assetId, b: o.isBuy, p: o.price, s: o.size, r: false, t: { limit: { tif: o.tif } } };
  return { type: 'order' as const, orders: [wire], grouping: 'na' as const };
}

/** keccak256(msgpack(action) ‖ nonce u64 BE ‖ 0x00) */
export function hlActionHash(action: unknown, nonce: number): Hex {
  const packed = msgpackEncode(action);
  const buf = new Uint8Array(packed.length + 9);
  buf.set(packed, 0);
  new DataView(buf.buffer).setBigUint64(packed.length, BigInt(nonce), false);
  buf[packed.length + 8] = 0;
  return keccak256(buf);
}

export function normalizePrivateKey(raw: string): Hex {
  const k = raw.trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(k)) throw new Error('Neplatný privátny kľúč Agent peňaženky (očakáva sa 64 hex znakov).');
  return `0x${k}` as Hex;
}

export async function signHlL1Action(privateKey: string, action: unknown, nonce: number, isMainnet = true) {
  const account = privateKeyToAccount(normalizePrivateKey(privateKey));
  const connectionId = hlActionHash(action, nonce);
  const sig = await account.signTypedData({
    domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
    types: { Agent: [{ name: 'source', type: 'string' }, { name: 'connectionId', type: 'bytes32' }] },
    primaryType: 'Agent',
    message: { source: isMainnet ? 'a' : 'b', connectionId },
  });
  const r = sig.slice(0, 66);
  const s = `0x${sig.slice(66, 130)}`;
  let v = parseInt(sig.slice(130, 132), 16);
  if (v < 27) v += 27;
  return { signature: { r, s, v }, signer: account.address };
}

export async function postHlExchange(action: unknown, nonce: number, signature: { r: string; s: string; v: number }, f: FetchLike = fetch) {
  const r = await f(`${HL_API}/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, nonce, signature }) });
  return (await r.json()) as { status: string; response?: { type?: string; data?: { statuses?: Array<Record<string, unknown>> } } | string };
}

/** Read-only spot balances of a public address. */
export async function fetchHlSpotBalances(address: string, f: FetchLike = fetch): Promise<Array<{ coin: string; total: number }>> {
  const j = await info<{ balances?: Array<{ coin: string; total: string }> }>({ type: 'spotClearinghouseState', user: address }, f);
  return (j.balances ?? []).map((b) => ({ coin: b.coin, total: Number(b.total) })).filter((b) => b.total > 0);
}
