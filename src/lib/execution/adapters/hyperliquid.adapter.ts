// Phase 9 — Hyperliquid L1 Spot (+ Unit) trade-only API adapter: read-only quotes + 1-click SPOT Market / SPOT 7D Limit
// signed by the Hyperliquid Agent wallet key (cannot withdraw). SPOT ONLY enforced on every order.
import { ARBITRUM_TOKENS, SOLANA_TOKENS, type ExecToken } from '../tokens';
import { pairOf, type ExecutionProvider, type SpotOrderResult, type SpotPair } from '../types';
import { checkOrderGuards } from '../guards';
import {
  HL_BASE_FOR_TOKEN,
  buildHlSpotOrderAction,
  fetchHlBook,
  fetchHlSpotMarkets,
  hlPriceStr,
  hlSizeStr,
  postHlExchange,
  signHlL1Action,
  simulateBuy,
  type HlSpotMarket,
} from '../hyperliquidSpot';
import { getSessionSecret } from '../keyVault';

export const HL_AGENT_KEY_ID = 'hyperliquid_agent_key';
/** Market orders are IOC limits capped at best ask × (1 + 0.5 %) — never above the 1 % impact stop. */
export const HL_MARKET_SLIPPAGE = 0.005;

export function hlMarketForToken(markets: HlSpotMarket[], tokenSymbol: string): HlSpotMarket | null {
  const base = HL_BASE_FOR_TOKEN[tokenSymbol];
  return base ? (markets.find((m) => m.base === base) ?? null) : null;
}

function hlPairs(): SpotPair[] {
  const map: Array<[ExecToken, string]> = [
    [SOLANA_TOKENS.SOL, 'USOL'],
    [{ ...ARBITRUM_TOKENS.WBTC, symbol: 'BTC' }, 'UBTC'],
    [ARBITRUM_TOKENS.wstETH, 'UETH'],
    [ARBITRUM_TOKENS.PAXG, 'XAUT0'],
  ];
  const hype: ExecToken = { symbol: 'HYPE', network: 'ARBITRUM', address: 'hyperliquid:HYPE', decimals: 2, holdToken: 'HYPE', holdNetwork: 'Hyperliquid Spot → Self-Custody' };
  return [{ ...pairOf(hype, ARBITRUM_TOKENS.USDC), pair: 'HYPE/USDC', baseAddress: hype.address }, ...map.map(([t, b]) => ({ ...pairOf(t, ARBITRUM_TOKENS.USDC), pair: `${b}/USDC` }))];
}

export const hyperliquidAdapter: ExecutionProvider = {
  id: 'hyperliquid',
  name: 'Hyperliquid Spot',
  mode: 'api',
  network: 'MULTI',
  supportsMarket: true,
  supportsLimit: true,
  requiresKey: true,
  supportedSpotPairs: hlPairs,
  buildDeepLink: () => ({ url: null, marketOnly: false }),
  async getSpotQuote({ token, amountUsd }) {
    const markets = await fetchHlSpotMarkets();
    const m = hlMarketForToken(markets, token.symbol);
    if (!m) return null;
    const sim = simulateBuy(await fetchHlBook(m.coin), amountUsd);
    if (!sim) return { providerId: 'hyperliquid', pair: m.pair, amountUsd, priceUsd: null, outAmount: null, priceImpactPct: null, source: 'Hyperliquid l2Book (nedostatočná hĺbka)' };
    return { providerId: 'hyperliquid', pair: m.pair, amountUsd, priceUsd: sim.avgPx, outAmount: sim.outQty, priceImpactPct: Math.round(sim.impactPct * 1000) / 1000, source: 'Hyperliquid l2Book' };
  },
  async executeSpotOrder(req, ctx): Promise<SpotOrderResult> {
    const base: SpotOrderResult = { ok: false, dryRun: ctx.dryRun, providerId: 'hyperliquid', pair: '', kind: req.kind, amountUsd: req.amountUsd, priceUsd: null, filledQty: null, orderId: null, statusSk: '' };
    try {
      const markets = await fetchHlSpotMarkets();
      const m = hlMarketForToken(markets, req.token.symbol);
      if (!m) return { ...base, errorSk: `${req.token.symbol} nemá povolený Hyperliquid spot pár.` };
      base.pair = m.pair;
      const book = await fetchHlBook(m.coin);
      const sim = simulateBuy(book, req.amountUsd);
      const bestAsk = book.asks[0]?.px ?? 0;
      const impact = req.kind === 'MARKET' ? (sim?.impactPct ?? null) : 0;
      const g = checkOrderGuards(
        { amountUsd: req.amountUsd, kind: req.kind, pair: m.pair, allowedPairs: markets.map((x) => x.pair), priceImpactPct: req.kind === 'MARKET' ? impact : null, limitPriceUsd: req.limitPriceUsd, confirmed: req.confirmed },
        ctx,
      );
      if (!g.ok) return { ...base, errorSk: g.errorsSk.join(' ') };
      if (req.kind === 'MARKET' && (!sim || !(bestAsk > 0))) return { ...base, errorSk: 'Nedá sa odhadnúť cena z order booku.' };
      const px = req.kind === 'MARKET' ? bestAsk * (1 + HL_MARKET_SLIPPAGE) : req.limitPriceUsd!;
      const refPx = req.kind === 'MARKET' ? sim!.avgPx : px;
      const size = hlSizeStr(req.amountUsd / refPx, m.szDecimals);
      if (!(Number(size) > 0)) return { ...base, errorSk: 'Veľkosť príkazu je 0 po zaokrúhlení.' };
      const action = buildHlSpotOrderAction({ assetId: m.assetId, isBuy: true, price: hlPriceStr(px, m.szDecimals), size, tif: req.kind === 'MARKET' ? 'Ioc' : 'Gtc' });
      if (ctx.dryRun) {
        return { ...base, ok: true, priceUsd: refPx, filledQty: Number(size), statusSk: `DRY-RUN: SPOT ${req.kind === 'MARKET' ? 'Market' : '7D Limit'} ${m.pair} · ${size} @ ${action.orders[0].p} — nič nebolo odoslané.` };
      }
      const key = getSessionSecret(HL_AGENT_KEY_ID);
      if (!key) return { ...base, errorSk: 'Chýba odomknutý Hyperliquid Agent kľúč (Nastavenia → Exekúcia & Burzy).' };
      const nonce = Date.now();
      const { signature } = await signHlL1Action(key, action, nonce, true);
      const res = await postHlExchange(action, nonce, signature);
      if (res.status !== 'ok') return { ...base, errorSk: `Hyperliquid: ${typeof res.response === 'string' ? res.response : res.status}` };
      const st = typeof res.response === 'object' ? res.response?.data?.statuses?.[0] : undefined;
      if (!st || 'error' in st) return { ...base, errorSk: `Hyperliquid: ${st && 'error' in st ? String(st.error) : 'bez stavu'}` };
      const filled = st.filled as { totalSz?: string; avgPx?: string; oid?: number } | undefined;
      const resting = st.resting as { oid?: number } | undefined;
      return {
        ...base,
        ok: true,
        priceUsd: filled?.avgPx ? Number(filled.avgPx) : refPx,
        filledQty: filled?.totalSz ? Number(filled.totalSz) : Number(size),
        orderId: String(filled?.oid ?? resting?.oid ?? ''),
        statusSk: filled ? `Vyplnené ${filled.totalSz} @ ${filled.avgPx}` : `Limit zadaný (oid ${resting?.oid ?? '—'})`,
      };
    } catch (e) {
      return { ...base, errorSk: e instanceof Error ? e.message : 'Hyperliquid chyba' };
    }
  },
};
