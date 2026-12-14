// Phase 9 — Lighter ZK L2 SPOT (read-only). Lighter transactions use a custom signature scheme (Poseidon2 + Schnorr)
// whose only reference implementation is the Go signer compiled to WebAssembly. That WASM signer is not bundled
// here, so Lighter execution is DISABLED (guarded) — no execution is faked. Prices / order books / balances are read
// directly from the public API (CORS allowed).
import { assertLighterSpotMarket } from './guards';

export const LIGHTER_API = 'https://mainnet.zklighter.elliot.ai';
export const LIGHTER_SIGNING_AVAILABLE = false;
export const LIGHTER_SIGNING_STATUS_SK = 'Lighter: podpis vyžaduje oficiálny WASM signer (lighter-go) — exekúcia vypnutá, len Read-Only ceny. Použi Deep Link.';

export const LIGHTER_BASE_FOR_TOKEN: Record<string, string> = { wstETH: 'ETH', ETH: 'ETH', UNI: 'UNI', PAXG: 'XAUT', GLDx: 'XAUT', gold: 'XAUT' };
export const LIGHTER_ALLOWED_BASES = ['ETH', 'UNI', 'XAUT'] as const;

export interface LighterSpotMarket {
  base: string;
  pair: string;
  marketId: number;
  marketType: string;
  sizeDecimals: number;
  priceDecimals: number;
  lastPrice: number | null;
}

type FetchLike = typeof fetch;

export async function fetchLighterSpotMarkets(f: FetchLike = fetch): Promise<LighterSpotMarket[]> {
  const r = await f(`${LIGHTER_API}/api/v1/orderBooks`);
  if (!r.ok) throw new Error(`Lighter orderBooks ${r.status}`);
  const j = (await r.json()) as { order_books?: Array<Record<string, unknown>> };
  const out: LighterSpotMarket[] = [];
  for (const o of j.order_books ?? []) {
    const symbol = String(o.symbol ?? '');
    const [base, quote] = symbol.split('/');
    if (quote !== 'USDC' || !(LIGHTER_ALLOWED_BASES as readonly string[]).includes(base)) continue;
    const marketId = Number(o.market_id);
    const marketType = String(o.market_type ?? '');
    try {
      assertLighterSpotMarket(marketId, marketType);
    } catch {
      continue;
    }
    out.push({
      base,
      pair: symbol,
      marketId,
      marketType,
      sizeDecimals: Number(o.supported_size_decimals ?? 0),
      priceDecimals: Number(o.supported_price_decimals ?? 0),
      lastPrice: o.last_trade_price != null ? Number(o.last_trade_price) : null,
    });
  }
  return out;
}

export async function fetchLighterBook(marketId: number, f: FetchLike = fetch): Promise<{ bids: Array<{ px: number; sz: number }>; asks: Array<{ px: number; sz: number }> }> {
  assertLighterSpotMarket(marketId);
  const r = await f(`${LIGHTER_API}/api/v1/orderBookOrders?market_id=${marketId}&limit=50`);
  if (!r.ok) throw new Error(`Lighter orderBookOrders ${r.status}`);
  const j = (await r.json()) as { bids?: Array<{ price: string; remaining_base_amount: string }>; asks?: Array<{ price: string; remaining_base_amount: string }> };
  const conv = (l?: Array<{ price: string; remaining_base_amount: string }>) => (l ?? []).map((x) => ({ px: Number(x.price), sz: Number(x.remaining_base_amount) })).filter((x) => x.px > 0 && x.sz > 0);
  return { bids: conv(j.bids).sort((a, b) => b.px - a.px), asks: conv(j.asks).sort((a, b) => a.px - b.px) };
}

/** Read-only spot balances by public account index. */
export async function fetchLighterBalances(accountIndex: string, f: FetchLike = fetch): Promise<Array<{ symbol: string; total: number }>> {
  if (!/^\d+$/.test(accountIndex)) return [];
  const r = await f(`${LIGHTER_API}/api/v1/account?by=index&value=${accountIndex}`);
  if (!r.ok) throw new Error(`Lighter account ${r.status}`);
  const j = (await r.json()) as { accounts?: Array<{ assets?: Array<{ symbol: string; balance: string }> }> };
  return (j.accounts?.[0]?.assets ?? []).map((a) => ({ symbol: a.symbol, total: Number(a.balance) })).filter((a) => a.total > 0);
}
