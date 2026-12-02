import { describe, expect, it } from 'vitest';
import {
  generateSampleCsv,
  generateSampleJson,
  parseFlexibleNumber,
  parsePortfolioImport,
} from '@/lib/portfolioImport';
import { derivePortfolioAndRotations } from '@/lib/rotationEngine';
import { DEFAULT_SYSTEM_STATE, type AdvisorTransaction, type MarketCache } from '@/lib/advisorAssets';

describe('portfolioImport — deterministic CSV & JSON portfolio import engine', () => {
  it('parses comma-delimited CSV with UTF-8 BOM, quoted fields, and header aliases', () => {
    const csv = [
      '\uFEFFticker,qty,avg_price,date,notes',
      'btc,0.25,"$61,500.50",2026-03-10,"Prvý, veľký nákup"',
      'sol,10,135.25,2026-03-11,Jupiter',
    ].join('\n');

    const res = parsePortfolioImport(csv, 'import.csv', { liveBtcPriceUsd: 70000 });
    expect(res.format).toBe('CSV');
    expect(res.errors).toHaveLength(0);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].symbol).toBe('BTC');
    expect(res.rows[0].quantity).toBe(0.25);
    expect(res.rows[0].price_usd).toBe(61500.5);
    expect(res.rows[0].total_usd).toBe(15375.13);
    expect(res.rows[0].note).toBe('Prvý, veľký nákup');
    expect(res.rows[1].symbol).toBe('SOL');
    expect(res.rows[1].btc_price_at_tx).toBe(70000);
  });

  it('parses semicolon-delimited CSV with European decimal commas', () => {
    const csv = [
      'symbol;quantity;avg_buy_price_usd;executed_at',
      'wstETH;1,25;2450,75;2026-04-01',
      'BRK.Bx;2;575,30;2026-04-02',
    ].join('\n');

    const res = parsePortfolioImport(csv, 'eu-export.csv', { liveBtcPriceUsd: 65000 });
    expect(res.errors).toHaveLength(0);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0].symbol).toBe('wstETH');
    expect(res.rows[0].quantity).toBe(1.25);
    expect(res.rows[0].price_usd).toBe(2450.75);
    expect(res.rows[1].symbol).toBe('BRK.Bx');
    expect(res.rows[1].price_usd).toBe(575.3);
  });

  it('parses JSON array, holdings object, and exported app JSON report format', () => {
    const arrRes = parsePortfolioImport(
      JSON.stringify([{ symbol: 'BTC', quantity: 0.1, avg_buy_price_usd: 60000 }]),
      'holdings.json',
      { liveBtcPriceUsd: 62000 },
    );
    expect(arrRes.errors).toHaveLength(0);
    expect(arrRes.rows).toHaveLength(1);
    expect(arrRes.rows[0].total_usd).toBe(6000);

    const reportJson = JSON.stringify({
      generated_at: '2026-05-01T10:00:00Z',
      portfolio: {
        dca_holdings: [
          { symbol: 'LINK', quantity: 50, price_usd: 14.2 },
          { symbol: 'AAVE', quantity: 0, price_usd: 150 },
        ],
      },
      vault: {
        holdings: [{ symbol: 'SPYx', quantity: 3, price_usd: 730.5 }],
      },
    });
    const reportRes = parsePortfolioImport(reportJson, 'btc-cycle-advisor-report.json', {
      liveBtcPriceUsd: 65000,
    });
    expect(reportRes.errors).toHaveLength(0);
    expect(reportRes.rows.map((r) => r.symbol)).toEqual(['LINK', 'SPYx']);
  });

  it('returns exact Slovak row-level validation errors for unknown symbols and invalid values', () => {
    const csv = [
      'symbol,quantity,avg_buy_price_usd',
      'BTC,0.1,60000',
      'XYZ,5,100',
      'SOL,-2,120',
      'AAVE,3,0',
    ].join('\n');

    const res = parsePortfolioImport(csv, 'bad.csv', { liveBtcPriceUsd: 60000 });
    expect(res.rows).toHaveLength(1);
    expect(res.errors).toHaveLength(3);
    expect(res.errors[0].messageSk).toBe('Riadok 3: Neznámy symbol "XYZ"');
    expect(res.errors[1].messageSk).toContain('Riadok 4');
    expect(res.errors[2].messageSk).toBe('Riadok 5: Priemerná cena musí byť väčšia než 0');
  });

  it('flags duplicate rows matching existing transactions on (symbol, quantity, price_usd, date)', () => {
    const existing: AdvisorTransaction[] = [
      {
        id: 'tx-1',
        created_at: '2026-01-15T14:22:00.000Z',
        tx_type: 'BUY_DCA',
        asset_symbol: 'BTC',
        quantity: 0.15,
        price_usd: 62500,
        total_usd: 9375,
        btc_price_at_tx: 62500,
        price_in_btc: 1,
        benchmark_btc_qty: 0.15,
        note: null,
      },
    ];

    const res = parsePortfolioImport(generateSampleCsv(), 'sample.csv', {
      existingTransactions: existing,
      liveBtcPriceUsd: 65000,
    });
    expect(res.errors).toHaveLength(0);
    expect(res.duplicateRows).toHaveLength(1);
    expect(res.duplicateRows[0].symbol).toBe('BTC');
    expect(res.validNonDuplicateRows).toHaveLength(1);
    expect(res.validNonDuplicateRows[0].symbol).toBe('SOL');
  });

  it('generates valid 2-row sample CSV and JSON templates & parses flexible numbers cleanly', () => {
    expect(parseFlexibleNumber('62500,50')).toBe(62500.5);
    expect(parseFlexibleNumber('$62,500.50')).toBe(62500.5);
    expect(parsePortfolioImport(generateSampleCsv(), 'sample.csv', { liveBtcPriceUsd: 65000 }).rows).toHaveLength(2);
    expect(parsePortfolioImport(generateSampleJson(), 'sample.json', { liveBtcPriceUsd: 65000 }).rows).toHaveLength(2);
  });

  it('respects benchmark_btc_qty = 0 for baseline holdings while still computing avgCostUsd and PnL', () => {
    const txs: AdvisorTransaction[] = [
      {
        id: 'baseline-sol',
        created_at: '2026-01-10T12:00:00.000Z',
        tx_type: 'BUY_DCA',
        asset_symbol: 'SOL',
        quantity: 10,
        price_usd: 100,
        total_usd: 1000,
        btc_price_at_tx: 60000,
        price_in_btc: 100 / 60000,
        benchmark_btc_qty: 0,
        note: 'Historický zostatok bez benchmarku',
      },
    ];
    const market = {
      id: 'latest',
      updated_at: new Date().toISOString(),
      btc_price_usd: 70000,
      btc_200w_sma: 48000,
      btc_200d_ema: 64000,
      btc_realized_price: 45000,
      btc_mvrv: 1.55,
      fear_greed_index: 50,
      mstr_price_usd: 180,
      mstr_mnav: 1.5,
      aave_usdc_borrow_apy: 6.5,
      sanity_status: 'OK',
      sanity_warnings: [],
      payload: {
        assets: {
          BTC: { price_usd: 70000 },
          SOL: { price_usd: 150 },
        },
      },
    } as unknown as MarketCache;

    const port = derivePortfolioAndRotations(DEFAULT_SYSTEM_STATE, txs, market, null);
    expect(port.benchmark.benchmarkBtc).toBe(0);
    expect(port.benchmark.hasBenchmarkData).toBe(false);
    expect(port.dcaBySymbol.SOL.quantity).toBe(10);
    expect(port.dcaBySymbol.SOL.avgCostUsd).toBe(100);
    expect(port.dcaBySymbol.SOL.pnlUsdPct).toBe(50);
  });
});
