// Phase 1 — batch-transfer suggestions (log-only; never sends anything).

export type BatchRouteKey = 'WBTC_TO_BTC' | 'WSTETH_TO_ETH' | 'JITOSOL_TO_SOL' | 'GLDX_TO_PAXG' | 'SUSDS_TO_SOLANA';

export interface BatchRoute {
  key: BatchRouteKey;
  fromSk: string;
  toSk: string;
  minUsd: number;
  /** share of the balance to move (JitoSOL: 67 %) */
  movePct: number;
  noteSk?: string;
}

export const BATCH_ROUTES: readonly BatchRoute[] = [
  { key: 'WBTC_TO_BTC', fromSk: 'WBTC (ARB)', toSk: 'Natívny BTC (Cold Storage)', minUsd: 500, movePct: 100 },
  { key: 'WSTETH_TO_ETH', fromSk: 'wstETH (ARB)', toSk: 'ETH mainnet', minUsd: 1000, movePct: 100 },
  { key: 'JITOSOL_TO_SOL', fromSk: 'JitoSOL (SOL)', toSk: 'Natívny SOL (Helius)', minUsd: 2000, movePct: 67, noteSk: 'vždy nechať 0.05 SOL na gas' },
  { key: 'GLDX_TO_PAXG', fromSk: 'GLDx (SOL)', toSk: 'PAXG/XAUT (ETH mainnet)', minUsd: 3000, movePct: 100, noteSk: 'len dlhodobá rezerva ($3 000–$5 000+)' },
  { key: 'SUSDS_TO_SOLANA', fromSk: 'sUSDS (ARB)', toSk: 'Solana (GLDx/SPYx/BRK.Bx)', minUsd: 150, movePct: 100 },
];

export const SOL_GAS_RESERVE = 0.05;

export interface BatchSuggestion {
  route: BatchRoute;
  availableUsd: number;
  moveUsd: number;
  ready: boolean;
  progressPct: number;
}

export function suggestBatchTransfers(
  balancesUsd: Partial<Record<BatchRouteKey, number>>,
  solPriceUsd?: number | null,
): BatchSuggestion[] {
  return BATCH_ROUTES.map((route) => {
    let availableUsd = Math.max(0, balancesUsd[route.key] ?? 0);
    if (route.key === 'JITOSOL_TO_SOL' && solPriceUsd && solPriceUsd > 0) {
      availableUsd = Math.max(0, availableUsd - SOL_GAS_RESERVE * solPriceUsd);
    }
    const ready = availableUsd >= route.minUsd;
    const moveUsd = ready ? Math.round(availableUsd * (route.movePct / 100) * 100) / 100 : 0;
    const progressPct = Math.min(100, Math.round((availableUsd / route.minUsd) * 1000) / 10);
    return { route, availableUsd: Math.round(availableUsd * 100) / 100, moveUsd, ready, progressPct };
  });
}
