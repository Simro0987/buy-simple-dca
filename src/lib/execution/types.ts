// Phase 9 — modular Execution Router: one interface for deep-link DEX adapters and trade-only spot API adapters.
import type { ExecNetwork, ExecToken } from './tokens';

export type ExecutionMode = 'deeplink' | 'api';
export type OrderKind = 'MARKET' | 'LIMIT_7D';

/** A whitelisted spot pair (quote USDC) + the long-term holding target of the bought token. */
export interface SpotPair {
  /** e.g. "WBTC/USDC" */
  pair: string;
  base: string;
  quote: 'USDC';
  network: ExecNetwork;
  baseAddress: string;
  holdToken: string;
  holdNetwork: string;
}

export interface SpotQuote {
  providerId: string;
  pair: string;
  /** USDC spent */
  amountUsd: number;
  priceUsd: number | null;
  /** estimated output in base token */
  outAmount: number | null;
  /** estimated price impact / slippage in % (null = unknown) */
  priceImpactPct: number | null;
  source: string;
}

export interface DeepLinkRequest {
  token: ExecToken;
  kind: OrderKind;
  amountUsd: number;
  limitPriceUsd?: number | null;
}

export interface DeepLinkResult {
  url: string | null;
  /** true when the requested 7D limit cannot be placed on this venue (market only) */
  marketOnly: boolean;
  noteSk?: string;
}

export interface SpotOrderRequest {
  token: ExecToken;
  kind: OrderKind;
  amountUsd: number;
  limitPriceUsd?: number | null;
  /** must be true — set only by the confirm modal after the user confirmed */
  confirmed: boolean;
}

export interface ExecutionContext {
  dryRun: boolean;
  maxOrderUsd: number;
}

export interface SpotOrderResult {
  ok: boolean;
  dryRun: boolean;
  providerId: string;
  pair: string;
  kind: OrderKind;
  amountUsd: number;
  priceUsd: number | null;
  filledQty: number | null;
  orderId: string | null;
  statusSk: string;
  errorSk?: string;
}

export interface ExecutionProvider {
  id: string;
  name: string;
  mode: ExecutionMode;
  /** 'MULTI' = same venue exists on both networks (still filtered per token network) */
  network: ExecNetwork | 'MULTI';
  supportsMarket: boolean;
  supportsLimit: boolean;
  supportedSpotPairs: () => SpotPair[];
  /** API adapters: read-only balances / key presence */
  requiresKey?: boolean;
  getSpotQuote(req: { token: ExecToken; amountUsd: number }): Promise<SpotQuote | null>;
  buildDeepLink(req: DeepLinkRequest): DeepLinkResult;
  executeSpotOrder?(req: SpotOrderRequest, ctx: ExecutionContext): Promise<SpotOrderResult>;
}

export function pairOf(base: ExecToken, quote: ExecToken): SpotPair {
  return { pair: `${base.symbol}/USDC`, base: base.symbol, quote: 'USDC', network: base.network, baseAddress: base.address, holdToken: base.holdToken, holdNetwork: base.holdNetwork };
}
export type { ExecNetwork, ExecToken };
