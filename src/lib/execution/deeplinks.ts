// Phase 9 — multi-DEX read-only deep links, strictly filtered by the token's network + whitelisted addresses.
// Links only pre-fill the swap UI; the app never connects a wallet for signing.
import { isWhitelistedToken, tokensOn, ARBITRUM_CHAIN_ID, type ExecNetwork, type ExecToken } from './tokens';
import { pairOf, type DeepLinkRequest, type DeepLinkResult, type ExecutionProvider, type SpotPair } from './types';

const e = encodeURIComponent;

function pairsFor(network: ExecNetwork, filter?: (t: ExecToken) => boolean): SpotPair[] {
  const all = tokensOn(network);
  const usdc = all.USDC;
  return Object.values(all)
    .filter((t) => t.symbol !== 'USDC' && (!filter || filter(t)))
    .map((t) => pairOf(t, usdc));
}

function guard(req: DeepLinkRequest, network: ExecNetwork): string | null {
  if (req.token.network !== network) return `Token ${req.token.symbol} nie je na sieti ${network}.`;
  if (!isWhitelistedToken(req.token)) return `Adresa ${req.token.symbol} nie je na whiteliste.`;
  if (req.token.symbol === 'USDC') return 'USDC je kotácia.';
  return null;
}

interface DexDef {
  id: string;
  name: string;
  network: ExecNetwork;
  supportsLimit: boolean;
  /** Raydium: Solana crypto pairs only */
  cryptoOnly?: boolean;
  url: (req: DeepLinkRequest, usdc: ExecToken) => string;
}

const arbUrl = {
  cow: (r: DeepLinkRequest, u: ExecToken) => `https://swap.cow.fi/#/${ARBITRUM_CHAIN_ID}/${r.kind === 'LIMIT_7D' ? 'limit' : 'swap'}/${u.address}/${r.token.address}`,
  oneinch: (r: DeepLinkRequest, u: ExecToken) =>
    r.kind === 'LIMIT_7D'
      ? `https://1inch.com/advanced/limit-order?src=${ARBITRUM_CHAIN_ID}:${u.address}&dst=${ARBITRUM_CHAIN_ID}:${r.token.address}`
      : `https://1inch.com/swap?src=${ARBITRUM_CHAIN_ID}:${u.address}&dst=${ARBITRUM_CHAIN_ID}:${r.token.address}`,
  matcha: (r: DeepLinkRequest, u: ExecToken) => `https://matcha.xyz/tokens/arbitrum/${u.address.toLowerCase()}?sellAmount=${e(r.amountUsd.toFixed(2))}&buyAddress=${r.token.address.toLowerCase()}`,
  openoceanArb: (r: DeepLinkRequest) => `https://app.openocean.finance/swap/arbitrum/USDC/${e(r.token.symbol)}`,
  jumperArb: (r: DeepLinkRequest, u: ExecToken) => `https://jumper.exchange/?fromChain=${ARBITRUM_CHAIN_ID}&fromToken=${u.address}&toChain=${ARBITRUM_CHAIN_ID}&toToken=${r.token.address}`,
};
const solUrl = {
  jupiter: (r: DeepLinkRequest, u: ExecToken) => (r.kind === 'LIMIT_7D' ? `https://jup.ag/limit/${u.address}-${r.token.address}` : `https://jup.ag/swap?sell=${u.address}&buy=${r.token.address}`),
  openoceanSol: (r: DeepLinkRequest) => `https://app.openocean.finance/swap/solana/USDC/${e(r.token.symbol)}`,
  raydium: (r: DeepLinkRequest, u: ExecToken) => `https://raydium.io/swap/?inputMint=${u.address}&outputMint=${r.token.address}`,
  jumperSol: (r: DeepLinkRequest, u: ExecToken) => `https://jumper.exchange/?fromChain=1151111081099710&fromToken=${u.address}&toChain=1151111081099710&toToken=${r.token.address}`,
};

export const DEX_DEFS: DexDef[] = [
  { id: 'cowswap', name: 'CoW Swap', network: 'ARBITRUM', supportsLimit: true, url: arbUrl.cow },
  { id: '1inch', name: '1inch', network: 'ARBITRUM', supportsLimit: true, url: arbUrl.oneinch },
  { id: 'matcha', name: 'Matcha', network: 'ARBITRUM', supportsLimit: false, url: arbUrl.matcha },
  { id: 'openocean-arbitrum', name: 'OpenOcean', network: 'ARBITRUM', supportsLimit: false, url: arbUrl.openoceanArb },
  { id: 'jumper-arbitrum', name: 'Jumper', network: 'ARBITRUM', supportsLimit: false, url: arbUrl.jumperArb },
  { id: 'jupiter', name: 'Jupiter', network: 'SOLANA', supportsLimit: true, url: solUrl.jupiter },
  { id: 'openocean-solana', name: 'OpenOcean', network: 'SOLANA', supportsLimit: false, url: solUrl.openoceanSol },
  { id: 'raydium', name: 'Raydium', network: 'SOLANA', supportsLimit: false, cryptoOnly: true, url: solUrl.raydium },
  { id: 'jumper-solana', name: 'Jumper', network: 'SOLANA', supportsLimit: false, url: solUrl.jumperSol },
];

export const DEFAULT_DEX: Record<ExecNetwork, string> = { ARBITRUM: 'cowswap', SOLANA: 'jupiter' };

function makeDex(d: DexDef): ExecutionProvider {
  const allowed = (t: ExecToken) => !(d.cryptoOnly && t.rwa);
  return {
    id: d.id,
    name: d.name,
    mode: 'deeplink',
    network: d.network,
    supportsMarket: true,
    supportsLimit: d.supportsLimit,
    supportedSpotPairs: () => pairsFor(d.network, allowed),
    async getSpotQuote() {
      return null; // deep-link venues: the quote is shown by the DEX itself
    },
    buildDeepLink(req) {
      const err = guard(req, d.network);
      if (err || !allowed(req.token)) return { url: null, marketOnly: false, noteSk: err ?? 'Raydium len pre Solana krypto páry.' };
      const usdc = tokensOn(d.network).USDC;
      const marketOnly = req.kind === 'LIMIT_7D' && !d.supportsLimit;
      return { url: d.url(marketOnly ? { ...req, kind: 'MARKET' } : req, usdc), marketOnly };
    },
  };
}

export const deeplinkAdapters: ExecutionProvider[] = DEX_DEFS.map(makeDex);

/** Deep-link adapters available for this token: same network only (+ Raydium crypto-only rule). */
export function deeplinksForToken(providers: readonly ExecutionProvider[], token: ExecToken): ExecutionProvider[] {
  return providers.filter((p) => p.mode === 'deeplink' && p.network === token.network && p.supportedSpotPairs().some((s) => s.base === token.symbol));
}

export interface ResolvedVenueLink {
  provider: ExecutionProvider;
  link: DeepLinkResult;
  /** for a 7D limit on a market-only DEX: the default limit adapter kept for the limit leg */
  limitFallback: { provider: ExecutionProvider; link: DeepLinkResult } | null;
  marketOnlyTag: boolean;
}

export function resolveDeepLink(providers: readonly ExecutionProvider[], providerId: string, req: DeepLinkRequest): ResolvedVenueLink | null {
  const list = deeplinksForToken(providers, req.token);
  const provider = list.find((p) => p.id === providerId) ?? list.find((p) => p.id === DEFAULT_DEX[req.token.network]);
  if (!provider) return null;
  const link = provider.buildDeepLink(req);
  let limitFallback: ResolvedVenueLink['limitFallback'] = null;
  if (req.kind === 'LIMIT_7D' && !provider.supportsLimit) {
    const def = list.find((p) => p.id === DEFAULT_DEX[req.token.network] && p.supportsLimit);
    if (def) limitFallback = { provider: def, link: def.buildDeepLink(req) };
  }
  return { provider, link, limitFallback, marketOnlyTag: req.kind === 'LIMIT_7D' && !provider.supportsLimit };
}
