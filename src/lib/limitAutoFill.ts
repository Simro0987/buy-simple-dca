/**
 * BTC Advisor Phase 4.12 — Automatic 7D Limit Auto-Fill Engine.
 * Idempotently detects OPEN 7D limit orders whose target price has been hit by live spot prices,
 * transitions them to FILLED, and emits corresponding BUY_LIMIT transactions without double-filling.
 */

import {
  isVaultAsset,
  type AdvisorLimitOrder,
  type AdvisorSymbol,
  type AdvisorTransaction,
} from '@/lib/advisorAssets';

export interface LimitAutoFillMatch {
  orderId: string;
  symbol: AdvisorSymbol;
  fillPriceUsd: number;
  liveSpotPriceUsd: number;
  quantity: number;
  orderUsd: number;
  toastSk: string;
}

export interface LimitAutoFillResult {
  matches: LimitAutoFillMatch[];
  updatedLimitOrders: AdvisorLimitOrder[];
  newTransactions: AdvisorTransaction[];
  addedDefiWbtcQty: number;
}

export function buildAutoFillTag(orderId: string): string {
  return `[AUTO-FILL:${orderId}]`;
}

function makeFallbackId(prefix: string, orderId: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${orderId}-${Date.now()}`;
}

/**
 * Pure deterministic evaluator for 7D limit order auto-fills.
 * - Triggers ONLY when `order.status === 'OPEN'` AND `livePrice > 0 && livePrice <= order.target_price_usd`.
 * - Strictly idempotent: skips any order whose `[AUTO-FILL:<orderId>]` tag already exists in `existingTransactions`.
 * - Uses `order.target_price_usd` as the deterministic limit fill execution price (limit buy guarantees target or better).
 */
export function evaluateLimitAutoFills(params: {
  limitOrders: readonly AdvisorLimitOrder[];
  livePricesUsd: Partial<Record<AdvisorSymbol, number>>;
  btcPriceUsd: number;
  existingTransactions: readonly AdvisorTransaction[];
  nowIso?: string;
}): LimitAutoFillResult {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const existingNotes = new Set<string>();
  for (const tx of params.existingTransactions) {
    if (tx.note) existingNotes.add(tx.note);
  }

  const alreadyFilledOrderIds = new Set<string>();
  for (const order of params.limitOrders) {
    const tag = buildAutoFillTag(order.id);
    for (const note of existingNotes) {
      if (note.includes(tag)) {
        alreadyFilledOrderIds.add(order.id);
        break;
      }
    }
  }

  const matches: LimitAutoFillMatch[] = [];
  const newTransactions: AdvisorTransaction[] = [];
  let addedDefiWbtcQty = 0;

  const updatedLimitOrders = params.limitOrders.map((order) => {
    if (order.status !== 'OPEN') return order;
    if (alreadyFilledOrderIds.has(order.id)) {
      return { ...order, status: 'FILLED' as const, filled_at: order.filled_at ?? nowIso };
    }

    const liveSpot = params.livePricesUsd[order.asset_symbol];
    if (typeof liveSpot !== 'number' || !Number.isFinite(liveSpot) || liveSpot <= 0) {
      return order;
    }
    if (order.target_price_usd <= 0 || liveSpot > order.target_price_usd) {
      return order;
    }

    const fillPriceUsd = order.target_price_usd;
    const quantity = Number((order.order_usd / fillPriceUsd).toFixed(8));
    const safeBtc =
      params.btcPriceUsd > 0 ? params.btcPriceUsd : order.asset_symbol === 'BTC' ? fillPriceUsd : 1;
    const priceInBtc = order.asset_symbol === 'BTC' ? 1 : Number((fillPriceUsd / safeBtc).toFixed(8));
    const benchmarkBtcQty = isVaultAsset(order.asset_symbol)
      ? 0
      : Number((order.order_usd / safeBtc).toFixed(8));

    const qtyDecimals = order.asset_symbol === 'BTC' ? 6 : 4;
    const priceDecimals = fillPriceUsd >= 100 ? 2 : 4;
    const toastSk = `✓ ${order.asset_symbol} LIMIT automaticky naplnený · ${quantity.toFixed(qtyDecimals)} @ $${fillPriceUsd.toFixed(priceDecimals)}`;

    matches.push({
      orderId: order.id,
      symbol: order.asset_symbol,
      fillPriceUsd,
      liveSpotPriceUsd: liveSpot,
      quantity,
      orderUsd: order.order_usd,
      toastSk,
    });

    newTransactions.push({
      id: makeFallbackId('autofill', order.id),
      created_at: nowIso,
      tx_type: 'BUY_LIMIT',
      asset_symbol: order.asset_symbol,
      quantity,
      price_usd: Number(fillPriceUsd.toFixed(6)),
      total_usd: Number(order.order_usd.toFixed(2)),
      btc_price_at_tx: Number(safeBtc.toFixed(2)),
      price_in_btc: priceInBtc,
      benchmark_btc_qty: benchmarkBtcQty,
      note: `Auto-Fill 7D limit (${order.dex_venue}) ${buildAutoFillTag(order.id)}`,
    });

    if (order.asset_symbol === 'BTC') {
      addedDefiWbtcQty += quantity;
    }

    return {
      ...order,
      status: 'FILLED' as const,
      filled_at: nowIso,
    };
  });

  return {
    matches,
    updatedLimitOrders,
    newTransactions,
    addedDefiWbtcQty: Number(addedDefiWbtcQty.toFixed(8)),
  };
}
