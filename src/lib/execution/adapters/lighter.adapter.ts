// Phase 9 — Lighter ZK L2 Spot trade-only API adapter: read-only quotes. Execution is guarded off because signing
// needs the official Lighter WASM signer (not bundled) — see LIGHTER_SIGNING_STATUS_SK. Nothing is faked.
import { ARBITRUM_TOKENS } from '../tokens';
import { pairOf, type ExecutionProvider, type SpotOrderResult } from '../types';
import { checkOrderGuards } from '../guards';
import { LIGHTER_BASE_FOR_TOKEN, LIGHTER_SIGNING_AVAILABLE, LIGHTER_SIGNING_STATUS_SK, fetchLighterBook, fetchLighterSpotMarkets } from '../lighterSpot';
import { simulateBuy } from '../hyperliquidSpot';

export const LIGHTER_API_KEY_ID = 'lighter_api_key';

export const lighterAdapter: ExecutionProvider = {
  id: 'lighter',
  name: 'Lighter Spot',
  mode: 'api',
  network: 'MULTI',
  supportsMarket: true,
  supportsLimit: true,
  requiresKey: true,
  supportedSpotPairs: () => [ARBITRUM_TOKENS.wstETH, ARBITRUM_TOKENS.UNI, ARBITRUM_TOKENS.PAXG].map((t) => ({ ...pairOf(t, ARBITRUM_TOKENS.USDC), pair: `${LIGHTER_BASE_FOR_TOKEN[t.symbol]}/USDC` })),
  buildDeepLink: () => ({ url: null, marketOnly: false }),
  async getSpotQuote({ token, amountUsd }) {
    const base = LIGHTER_BASE_FOR_TOKEN[token.symbol];
    if (!base) return null;
    const m = (await fetchLighterSpotMarkets()).find((x) => x.base === base);
    if (!m) return null;
    const sim = simulateBuy(await fetchLighterBook(m.marketId), amountUsd);
    return { providerId: 'lighter', pair: m.pair, amountUsd, priceUsd: sim?.avgPx ?? m.lastPrice, outAmount: sim?.outQty ?? null, priceImpactPct: sim ? Math.round(sim.impactPct * 1000) / 1000 : null, source: 'Lighter order book' };
  },
  async executeSpotOrder(req, ctx): Promise<SpotOrderResult> {
    const base = LIGHTER_BASE_FOR_TOKEN[req.token.symbol];
    const pair = base ? `${base}/USDC` : '';
    const res: SpotOrderResult = { ok: false, dryRun: ctx.dryRun, providerId: 'lighter', pair, kind: req.kind, amountUsd: req.amountUsd, priceUsd: null, filledQty: null, orderId: null, statusSk: '' };
    const g = checkOrderGuards({ amountUsd: req.amountUsd, kind: req.kind, pair, allowedPairs: ['ETH/USDC', 'UNI/USDC', 'XAUT/USDC'], priceImpactPct: null, limitPriceUsd: req.limitPriceUsd, confirmed: req.confirmed }, ctx);
    if (!g.ok) return { ...res, errorSk: g.errorsSk.join(' ') };
    if (ctx.dryRun) {
      const q = await lighterAdapter.getSpotQuote({ token: req.token, amountUsd: req.amountUsd }).catch(() => null);
      return { ...res, ok: true, priceUsd: q?.priceUsd ?? null, statusSk: `DRY-RUN: SPOT ${req.kind === 'MARKET' ? 'Market' : '7D Limit'} ${pair} $${req.amountUsd.toFixed(2)} — nič nebolo odoslané.` };
    }
    if (!LIGHTER_SIGNING_AVAILABLE) return { ...res, errorSk: LIGHTER_SIGNING_STATUS_SK };
    return { ...res, errorSk: LIGHTER_SIGNING_STATUS_SK };
  },
};
