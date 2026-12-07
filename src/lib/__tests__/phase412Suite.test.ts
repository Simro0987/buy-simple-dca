import { describe, expect, it } from 'vitest';
import { evaluateLimitAutoFills, buildAutoFillTag } from '@/lib/limitAutoFill';
import {
  computeBasketDonutData,
  filterSeriesByTimeframe,
} from '@/lib/portfolioAnalytics';
import { ASSET_MAP, type AdvisorLimitOrder, type AdvisorTransaction } from '@/lib/advisorAssets';
import type { PortfolioAndRotationResult } from '@/lib/rotationEngine';
import type { VaultEngineResult } from '@/lib/vaultEngine';

describe('Limit Auto-Fill Engine (limitAutoFill.ts)', () => {
  const baseOrder: AdvisorLimitOrder = {
    id: 'lim-101',
    created_at: '2026-12-01T10:00:00.000Z',
    expires_at: '2026-12-08T10:00:00.000Z',
    asset_symbol: 'SOL',
    network: 'SOLANA',
    dex_venue: 'Jupiter',
    target_price_usd: 150,
    order_usd: 75,
    status: 'OPEN',
    filled_at: null,
  };

  it('automatically fills OPEN limit order when live price <= target_price_usd and emits BUY_LIMIT tx + Slovak toast', () => {
    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 148.5, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [],
      nowIso: '2026-12-03T01:00:00.000Z',
    });

    expect(res.matches).toHaveLength(1);
    expect(res.matches[0].symbol).toBe('SOL');
    expect(res.matches[0].quantity).toBeCloseTo(0.5, 6);
    expect(res.matches[0].toastSk).toContain('✓ SOL LIMIT automaticky naplnený');
    expect(res.updatedLimitOrders[0].status).toBe('FILLED');
    expect(res.newTransactions).toHaveLength(1);
    expect(res.newTransactions[0].tx_type).toBe('BUY_LIMIT');
    expect(res.newTransactions[0].note).toContain(buildAutoFillTag('lim-101'));
  });

  it('does NOT fill when live price is strictly above target_price_usd', () => {
    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 155.25, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [],
    });

    expect(res.matches).toHaveLength(0);
    expect(res.newTransactions).toHaveLength(0);
    expect(res.updatedLimitOrders[0].status).toBe('OPEN');
  });

  it('is strictly idempotent and never double-fills an order already recorded in transactions', () => {
    const existingTx: AdvisorTransaction = {
      id: 'tx-already',
      created_at: '2026-12-03T00:00:00.000Z',
      tx_type: 'BUY_LIMIT',
      asset_symbol: 'SOL',
      quantity: 0.5,
      price_usd: 150,
      total_usd: 75,
      btc_price_at_tx: 88000,
      price_in_btc: 0.0017,
      benchmark_btc_qty: 0.00085,
      note: `Auto-Fill 7D limit (Jupiter) ${buildAutoFillTag('lim-101')}`,
    };

    const res = evaluateLimitAutoFills({
      limitOrders: [baseOrder],
      livePricesUsd: { SOL: 140, BTC: 88000 },
      btcPriceUsd: 88000,
      existingTransactions: [existingTx],
    });

    expect(res.matches).toHaveLength(0);
    expect(res.newTransactions).toHaveLength(0);
    expect(res.updatedLimitOrders[0].status).toBe('FILLED');
  });
});

describe('Core Portfolio Donut & Timeframe Filtering (portfolioAnalytics.ts)', () => {
  it('computes 4-basket donut percentages summing cleanly to 100%', () => {
    const mockPortfolio = {
      dcaHoldings: [
        { asset: ASSET_MAP.BTC, valueUsd: 5000 },
        { asset: ASSET_MAP.SOL, valueUsd: 2000 },
        { asset: ASSET_MAP.PENDLE, valueUsd: 1000 },
      ],
    } as unknown as PortfolioAndRotationResult;
    const mockVault = { totalVaultUsd: 2000 } as unknown as VaultEngineResult;

    const slices = computeBasketDonutData({ portfolio: mockPortfolio, vault: mockVault });
    expect(slices).toHaveLength(4);
    expect(slices.find((s) => s.key === 'CORE')?.pct).toBe(50);
    expect(slices.find((s) => s.key === 'SATELLITE')?.pct).toBe(20);
    expect(slices.find((s) => s.key === 'HIGH_BETA')?.pct).toBe(10);
    expect(slices.find((s) => s.key === 'VAULT')?.pct).toBe(20);
  });

  it('filters series by 1W/1M/3M/1Y/ALL timeframe windows', () => {
    const nowMs = new Date('2026-12-03T00:00:00Z').getTime();
    const series = [
      { label: 'old', createdAtIso: '2026-01-01T00:00:00Z' },
      { label: 'm1', createdAtIso: '2026-11-20T00:00:00Z' },
      { label: 'w1', createdAtIso: '2026-12-01T00:00:00Z' },
      { label: 'now', createdAtIso: '2026-12-03T00:00:00Z' },
    ];
    expect(filterSeriesByTimeframe(series, '1W', nowMs)).toHaveLength(2);
    expect(filterSeriesByTimeframe(series, '1M', nowMs)).toHaveLength(3);
    expect(filterSeriesByTimeframe(series, 'ALL', nowMs)).toHaveLength(4);
  });
});
