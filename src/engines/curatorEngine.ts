// Phase 2 — Curator Engine (pure). Non-KYC, non-custodial DEX/aggregator routes only (no CEX).
// Live quotes are fetched in `curatorQuotes.ts`; this module ranks them, applies the GAS GUARD
// and the network-consolidation rule. Advisory only — nothing is signed or executed.

export type NetworkId = 'ARBITRUM' | 'BASE' | 'BNB' | 'SOLANA' | 'HYPERLIQUID' | 'ROBINHOOD' | 'ETHEREUM' | 'OPTIMISM' | 'POLYGON' | 'AVALANCHE';

export interface NetworkDef {
  id: NetworkId;
  labelSk: string;
  chainId: number | null;
  nativeGasSymbol: string;
  /** DefiLlama coins prefix, e.g. `arbitrum:` */
  llamaChain: string | null;
  goplusChainId: string | null;
  rpcUrl: string | null;
  cowSlug: string | null;
  openOceanSlug: string | null;
  kyberSlug: string | null;
  lifiChainId: number | null;
  /** cheap DCA network (consolidation candidates) */
  cheap: boolean;
}

const REGISTRY = new Map<NetworkId, NetworkDef>();

/** Pluggable: add or override a network without touching the engine. */
export function registerNetwork(def: NetworkDef): void {
  REGISTRY.set(def.id, def);
}
export function getNetwork(id: NetworkId): NetworkDef | undefined {
  return REGISTRY.get(id);
}
export function listNetworks(): NetworkDef[] {
  return [...REGISTRY.values()];
}

registerNetwork({ id: 'ARBITRUM', labelSk: 'Arbitrum', chainId: 42161, nativeGasSymbol: 'ETH', llamaChain: 'arbitrum', goplusChainId: '42161', rpcUrl: 'https://arb1.arbitrum.io/rpc', cowSlug: 'arbitrum_one', openOceanSlug: 'arbitrum', kyberSlug: 'arbitrum', lifiChainId: 42161, cheap: true });
registerNetwork({ id: 'BASE', labelSk: 'Base', chainId: 8453, nativeGasSymbol: 'ETH', llamaChain: 'base', goplusChainId: '8453', rpcUrl: 'https://mainnet.base.org', cowSlug: 'base', openOceanSlug: 'base', kyberSlug: 'base', lifiChainId: 8453, cheap: true });
registerNetwork({ id: 'BNB', labelSk: 'BNB Chain', chainId: 56, nativeGasSymbol: 'BNB', llamaChain: 'bsc', goplusChainId: '56', rpcUrl: 'https://bsc-dataseed.bnbchain.org', cowSlug: null, openOceanSlug: 'bsc', kyberSlug: 'bsc', lifiChainId: 56, cheap: true });
registerNetwork({ id: 'SOLANA', labelSk: 'Solana', chainId: null, nativeGasSymbol: 'SOL', llamaChain: 'solana', goplusChainId: null, rpcUrl: null, cowSlug: null, openOceanSlug: null, kyberSlug: null, lifiChainId: 1151111081099710, cheap: true });
registerNetwork({ id: 'HYPERLIQUID', labelSk: 'Hyperliquid (HyperCore)', chainId: null, nativeGasSymbol: 'USDC', llamaChain: null, goplusChainId: null, rpcUrl: null, cowSlug: null, openOceanSlug: null, kyberSlug: null, lifiChainId: null, cheap: true });
// Robinhood Chain L2: registered so the architecture is ready; no verified route is listed until a whitelisted venue supports it.
registerNetwork({ id: 'ROBINHOOD', labelSk: 'Robinhood Chain L2', chainId: null, nativeGasSymbol: 'ETH', llamaChain: null, goplusChainId: null, rpcUrl: null, cowSlug: null, openOceanSlug: null, kyberSlug: null, lifiChainId: null, cheap: true });
registerNetwork({ id: 'ETHEREUM', labelSk: 'Ethereum L1', chainId: 1, nativeGasSymbol: 'ETH', llamaChain: 'ethereum', goplusChainId: '1', rpcUrl: 'https://ethereum-rpc.publicnode.com', cowSlug: 'mainnet', openOceanSlug: 'eth', kyberSlug: 'ethereum', lifiChainId: 1, cheap: false });
// Phase 7 — remaining low-cost DCA networks (identifiers + public routing slugs only)
registerNetwork({ id: 'OPTIMISM', labelSk: 'Optimism (OP)', chainId: 10, nativeGasSymbol: 'ETH', llamaChain: 'optimism', goplusChainId: '10', rpcUrl: 'https://mainnet.optimism.io', cowSlug: null, openOceanSlug: 'optimism', kyberSlug: 'optimism', lifiChainId: 10, cheap: true });
registerNetwork({ id: 'POLYGON', labelSk: 'Polygon', chainId: 137, nativeGasSymbol: 'POL', llamaChain: 'polygon', goplusChainId: '137', rpcUrl: 'https://polygon-rpc.com', cowSlug: null, openOceanSlug: 'polygon', kyberSlug: 'polygon', lifiChainId: 137, cheap: true });
registerNetwork({ id: 'AVALANCHE', labelSk: 'Avalanche (AVAX)', chainId: 43114, nativeGasSymbol: 'AVAX', llamaChain: 'avax', goplusChainId: '43114', rpcUrl: 'https://api.avax.network/ext/bc/C/rpc', cowSlug: null, openOceanSlug: 'avax', kyberSlug: 'avalanche', lifiChainId: 43114, cheap: true });

/**
 * Phase 7 — hard allow-list of DCA networks (Discovery, Watchlist, promotions / weekly DCA orders).
 * Ethereum L1 is banned for DCA; it is allowed ONLY for batch transfers (see `l1BatchTransferAllowed`).
 */
// Phase 8 (Ryan t25u): the DCA ban blocks ONLY Ethereum L1 — HyperEVM (HYPE) and every other low-cost chain stay allowed.
export const ALLOWED_DCA_NETWORKS: readonly NetworkId[] = ['ARBITRUM', 'SOLANA', 'BASE', 'OPTIMISM', 'POLYGON', 'AVALANCHE', 'BNB', 'ROBINHOOD', 'HYPERLIQUID'];
const ALLOWED_DCA_SET = new Set<string>(ALLOWED_DCA_NETWORKS);
export function isDcaNetworkAllowed(network: string | null | undefined): boolean {
  return !!network && ALLOWED_DCA_SET.has(network);
}
export const DCA_NETWORK_BAN_REASON_SK = 'Ethereum L1 je pre DCA zakázané (len dávkové presuny)';
export function dcaNetworkBanReason(network: string): string {
  return network === 'ETHEREUM' ? DCA_NETWORK_BAN_REASON_SK : `Sieť ${getNetwork(network as NetworkId)?.labelSk ?? network} nie je povolená pre DCA`;
}
/** Ethereum L1 batch transfers only: wstETH from $1,000, PAXG / XAUT from $3,000 (recommended $3,000–5,000+). */
export const L1_BATCH_MIN_USD: Readonly<Record<string, number>> = { wstETH: 1000, PAXG: 3000, XAUT: 3000 };
export function l1BatchTransferAllowed(symbol: string, amountUsd: number): boolean {
  const min = L1_BATCH_MIN_USD[symbol];
  return min !== undefined && Number.isFinite(amountUsd) && amountUsd >= min;
}

export type VenueId = 'cow' | 'matcha' | '1inch' | 'openocean' | 'jumper' | 'jupiter' | 'hyperliquid' | 'kyberswap';

export interface VenueDef {
  id: VenueId;
  nameSk: string;
  verifiedDomain: string;
  mevProtected: boolean;
  /** public keyless quote endpoint available → live quotes; otherwise never listed */
  publicQuote: boolean;
}

/** Whitelist of verified non-KYC DEXes / aggregators (anti-phishing domains). */
export const VENUES: Record<VenueId, VenueDef> = {
  cow: { id: 'cow', nameSk: 'CoW Swap', verifiedDomain: 'swap.cow.fi', mevProtected: true, publicQuote: true },
  matcha: { id: 'matcha', nameSk: 'Matcha', verifiedDomain: 'matcha.xyz', mevProtected: false, publicQuote: false },
  '1inch': { id: '1inch', nameSk: '1inch', verifiedDomain: 'app.1inch.io', mevProtected: true, publicQuote: false },
  openocean: { id: 'openocean', nameSk: 'OpenOcean', verifiedDomain: 'app.openocean.finance', mevProtected: false, publicQuote: true },
  jumper: { id: 'jumper', nameSk: 'Jumper Exchange', verifiedDomain: 'jumper.exchange', mevProtected: false, publicQuote: true },
  jupiter: { id: 'jupiter', nameSk: 'Jupiter', verifiedDomain: 'jup.ag', mevProtected: false, publicQuote: true },
  hyperliquid: { id: 'hyperliquid', nameSk: 'Hyperliquid Spot', verifiedDomain: 'app.hyperliquid.xyz', mevProtected: false, publicQuote: true },
  kyberswap: { id: 'kyberswap', nameSk: 'KyberSwap', verifiedDomain: 'kyberswap.com', mevProtected: false, publicQuote: true },
};

export interface RouteQuote {
  venue: VenueId;
  network: NetworkId;
  inUsd: number;
  outUnits: number;
  /** output valued at the live reference price */
  outUsd: number;
  feeGasUsd: number;
  impactPct: number | null;
  /** true when gas/fee is a labelled estimate instead of a quoted value */
  feeEstimated: boolean;
}

export interface RankedRoute extends RouteQuote {
  netOutUsd: number;
  feePct: number;
  nameSk: string;
  verifiedDomain: string;
  mevProtected: boolean;
  gasGuardOk: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
export const GAS_GUARD_PCT = 1;
export const MAX_ROUTES = 5;

/** Ranks only working quotes by net output (after fees + slippage). Max 5; never lists unsupported venues. */
export function rankRoutes(quotes: ReadonlyArray<RouteQuote | null | undefined>): RankedRoute[] {
  return quotes
    .filter((q): q is RouteQuote => !!q && VENUES[q.venue]?.publicQuote === true && Number.isFinite(q.outUsd) && q.outUsd > 0 && q.inUsd > 0)
    .map((q) => {
      const v = VENUES[q.venue];
      const net = q.outUsd - q.feeGasUsd;
      const feePct = (q.feeGasUsd / q.inUsd) * 100;
      return { ...q, netOutUsd: r2(net), feePct: r2(feePct), nameSk: v.nameSk, verifiedDomain: v.verifiedDomain, mevProtected: v.mevProtected, gasGuardOk: feePct <= GAS_GUARD_PCT };
    })
    .sort((a, b) => b.netOutUsd - a.netOutUsd)
    .slice(0, MAX_ROUTES);
}

export interface GasGuardResult {
  ok: boolean;
  feePct: number | null;
  minTicketUsd: number | null;
  noteSk: string;
}

/** GAS GUARD: never propose a buy whose fee (gas + swap) exceeds 1 % — accumulate instead. */
export function gasGuard(routes: readonly RankedRoute[], inUsd: number): GasGuardResult {
  const best = routes.find((r) => r.gasGuardOk) ?? null;
  if (best) return { ok: true, feePct: best.feePct, minTicketUsd: null, noteSk: `Poplatok ${best.feePct} % ≤ 1 %` };
  const cheapest = [...routes].sort((a, b) => a.feeGasUsd - b.feeGasUsd)[0];
  if (!cheapest) return { ok: false, feePct: null, minTicketUsd: null, noteSk: 'Žiadna funkčná trasa — skús neskôr' };
  const min = cheapest.feeGasUsd / (GAS_GUARD_PCT / 100);
  return {
    ok: false,
    feePct: cheapest.feePct,
    minTicketUsd: r2(min),
    noteSk: `GAS POISTKA: poplatok ${cheapest.feePct} % > 1 % pri $${r2(inUsd)} — kumuluj do ďalšieho týždňa (min. ~$${Math.ceil(min)})`,
  };
}

/** Yellow note before the first buy / bridge on a network the user has not used yet. */
export function nativeGasNote(network: NetworkId, usedNetworks: ReadonlySet<NetworkId>): string | null {
  if (usedNetworks.has(network)) return null;
  const n = getNetwork(network);
  if (!n) return null;
  if (network === 'HYPERLIQUID') return 'Nová sieť: HyperCore spot je bez gasu, ale potrebuješ USDC na Hyperliquid (vklad cez Arbitrum = ETH na gas).';
  return `Nová sieť ${n.labelSk}: pred prvým nákupom/bridge si zabezpeč natívny gas token ${n.nativeGasSymbol}.`;
}

export interface Availability {
  network: NetworkId;
  liquidityUsd: number | null;
}

/**
 * Consolidation rule: stay on networks already in use. A new network is proposed only when the
 * token is not available on a used network, or its liquidity there is ≥ 3× better.
 */
export function chooseNetwork(avail: readonly Availability[], used: ReadonlySet<NetworkId>): { network: NetworkId | null; isNew: boolean; reasonSk: string } {
  const supported = avail.filter((a) => getNetwork(a.network));
  if (supported.length === 0) return { network: null, isNew: false, reasonSk: 'Token nie je na podporovanej sieti' };
  // Phase 7: hard DCA allow-list — Ethereum L1 (and any non-listed chain) is never chosen for DCA
  const known = supported.filter((a) => isDcaNetworkAllowed(a.network));
  if (known.length === 0) return { network: null, isNew: false, reasonSk: dcaNetworkBanReason(supported[0].network) };
  const liq = (a: Availability) => a.liquidityUsd ?? 0;
  const onUsed = known.filter((a) => used.has(a.network)).sort((a, b) => liq(b) - liq(a))[0];
  const best = [...known].sort((a, b) => {
    const cheap = Number(getNetwork(b.network)!.cheap) - Number(getNetwork(a.network)!.cheap);
    return cheap !== 0 ? cheap : liq(b) - liq(a);
  })[0];
  if (onUsed && (best.network === onUsed.network || liq(best) < 3 * liq(onUsed))) {
    return { network: onUsed.network, isNew: false, reasonSk: `Konsolidácia: ostávame na ${getNetwork(onUsed.network)!.labelSk}` };
  }
  return {
    network: best.network,
    isNew: !used.has(best.network),
    reasonSk: onUsed ? `Nová sieť: likvidita ≥ 3× lepšia než na ${getNetwork(onUsed.network)!.labelSk}` : 'Nová sieť: token inde nie je',
  };
}

/** Routing tokens (contract identifiers, not market data). Stable USDC per network as the input leg. */
export interface RouteToken {
  address: string;
  decimals: number;
}
export const USDC: Partial<Record<NetworkId, RouteToken>> = {
  ARBITRUM: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  BASE: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
  BNB: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
  ETHEREUM: { address: '0xA0b86991c6218b36c1d19D4a2E9Eb0cE3606eB48', decimals: 6 },
  SOLANA: { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  OPTIMISM: { address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
  POLYGON: { address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
  AVALANCHE: { address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', decimals: 6 },
};

/** Execution tokens for the existing advisor assets (where they are bought). */
export const ASSET_ROUTE_TOKENS: Record<string, { network: NetworkId; address: string; decimals: number; hlSymbol?: string }> = {
  BTC: { network: 'ARBITRUM', address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  wstETH: { network: 'ARBITRUM', address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  LINK: { network: 'ARBITRUM', address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  AAVE: { network: 'ARBITRUM', address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  PENDLE: { network: 'ARBITRUM', address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
  UNI: { network: 'ARBITRUM', address: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', decimals: 18 },
  SOL: { network: 'SOLANA', address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', decimals: 9 },
  RENDER: { network: 'SOLANA', address: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', decimals: 8 },
  MSTRx: { network: 'SOLANA', address: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', decimals: 8 },
  SPYx: { network: 'SOLANA', address: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', decimals: 8 },
  'BRK.Bx': { network: 'SOLANA', address: 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x', decimals: 8 },
  GLDx: { network: 'SOLANA', address: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re', decimals: 8 },
  HYPE: { network: 'HYPERLIQUID', address: 'HYPE', decimals: 8, hlSymbol: 'HYPE' },
};
