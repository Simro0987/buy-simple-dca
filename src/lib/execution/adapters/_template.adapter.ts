// Phase 9 — TEMPLATE for a future exchange adapter (e.g. Arcus, NEAR Intents).
// To add an exchange: 1) copy this file to <exchange>.adapter.ts and fill it in,
// 2) add ONE line `registerAdapter(<exchange>Adapter)` in ../registry.ts. No UI or engine changes needed.
// Rules: SPOT ONLY (no perps / futures / margin), trade-only keys without withdrawal rights, keys only from the
// encrypted local key vault (session memory), respect Dry-Run and the max order cap via checkOrderGuards().
import type { ExecutionProvider } from '../types';

export const templateAdapter: ExecutionProvider = {
  id: 'template',
  name: 'Template Exchange',
  mode: 'api',
  network: 'MULTI',
  supportsMarket: true,
  supportsLimit: false,
  requiresKey: true,
  supportedSpotPairs: () => [],
  async getSpotQuote() {
    return null;
  },
  buildDeepLink() {
    return { url: null, marketOnly: false };
  },
  async executeSpotOrder(req, ctx) {
    return { ok: false, dryRun: ctx.dryRun, providerId: 'template', pair: '', kind: req.kind, amountUsd: req.amountUsd, priceUsd: null, filledQty: null, orderId: null, statusSk: '', errorSk: 'Template — neimplementované.' };
  },
};
