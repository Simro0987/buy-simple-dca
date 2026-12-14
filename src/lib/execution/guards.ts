// Phase 9 — hard execution guards: SPOT ONLY, whitelisted pairs, max order cap, dry-run, price-impact stop.
import type { ExecutionContext, OrderKind } from './types';

export const MAX_PRICE_IMPACT_PCT = 1;
export const HL_SPOT_ASSET_OFFSET = 10_000;

export class SpotOnlyError extends Error {}

/** Hyperliquid spot asset id = 10 000 + spot index. Anything below 10 000 is a perp index → rejected. */
export function assertHyperliquidSpotAsset(assetId: number): void {
  if (!Number.isInteger(assetId) || assetId < HL_SPOT_ASSET_OFFSET || assetId >= 100_000) {
    throw new SpotOnlyError(`SPOT ONLY: asset id ${assetId} nie je spot (povolené len 10000 + spot index).`);
  }
}

/** Lighter spot markets have market_id ≥ 2048 and market_type 'spot'; perps are 0–2047. */
export function assertLighterSpotMarket(marketId: number, marketType?: string): void {
  if (!Number.isInteger(marketId) || marketId < 2048 || (marketType !== undefined && marketType !== 'spot')) {
    throw new SpotOnlyError(`SPOT ONLY: market ${marketId} (${marketType ?? '?'}) nie je spot.`);
  }
}

export interface GuardInput {
  amountUsd: number;
  kind: OrderKind;
  pair: string;
  allowedPairs: readonly string[];
  priceImpactPct: number | null;
  limitPriceUsd?: number | null;
  confirmed: boolean;
}

export interface GuardResult {
  ok: boolean;
  errorsSk: string[];
}

export function checkOrderGuards(i: GuardInput, ctx: ExecutionContext): GuardResult {
  const errors: string[] = [];
  if (!i.confirmed) errors.push('Príkaz nebol potvrdený v modale.');
  if (!(i.amountUsd > 0)) errors.push('Suma musí byť > 0.');
  if (i.amountUsd > ctx.maxOrderUsd) errors.push(`Suma $${i.amountUsd.toFixed(2)} presahuje max. limit $${ctx.maxOrderUsd.toFixed(2)} na 1 API príkaz.`);
  if (!i.allowedPairs.includes(i.pair)) errors.push(`Pár ${i.pair} nie je v spot whiteliste.`);
  if (i.kind !== 'MARKET' && i.kind !== 'LIMIT_7D') errors.push('Povolené sú len SPOT Market / SPOT 7D Limit.');
  if (i.kind === 'LIMIT_7D' && !(i.limitPriceUsd && i.limitPriceUsd > 0)) errors.push('Chýba limitná cena.');
  if (i.priceImpactPct !== null && i.priceImpactPct > MAX_PRICE_IMPACT_PCT) errors.push(`Price impact ${i.priceImpactPct.toFixed(2)} % > 1 % — hard stop.`);
  return { ok: errors.length === 0, errorsSk: errors };
}
