import { describe, expect, it } from 'vitest';
import {
  ACTIVE_SENTINEL_PROTOCOLS,
  evaluateProtocolTvl,
  evaluateSusdsPeg,
  evaluateWbtcPeg,
  mergeSkySusdsAlerts,
  summarizeSentinelAlerts,
} from '@/lib/sentinelEngine';
import type { ProtocolAlertRow } from '@/lib/advisorAssets';

describe('sentinelEngine — Protocol Exploit Sentinel (Phase 4.6)', () => {
  it('flags WARNING on >10% TVL drop, CRITICAL on >20% TVL drop, and never false-OK on null', () => {
    const ok = evaluateProtocolTvl({
      protocolKey: 'aave-v3',
      protocolLabel: 'Aave V3',
      currentTvlUsd: 950,
      prevTvl24hUsd: 1000,
    });
    expect(ok.severity).toBe('OK');

    const warn = evaluateProtocolTvl({
      protocolKey: 'aave-v3',
      protocolLabel: 'Aave V3',
      currentTvlUsd: 860,
      prevTvl24hUsd: 1000,
    });
    expect(warn.severity).toBe('WARNING');
    expect(warn.tvl_change_24h_pct).toBeCloseTo(-14, 1);

    const crit = evaluateProtocolTvl({
      protocolKey: 'lido',
      protocolLabel: 'Lido',
      currentTvlUsd: 720,
      prevTvl24hUsd: 1000,
    });
    expect(crit.severity).toBe('CRITICAL');
    expect(crit.tvl_change_24h_pct).toBeCloseTo(-28, 1);

    // API failure (null TVL) MUST NEVER return OK
    const unavailable = evaluateProtocolTvl({
      protocolKey: 'sky-susds',
      protocolLabel: 'Sky / sUSDS',
      currentTvlUsd: null,
      prevTvl24hUsd: 1000,
    });
    expect(unavailable.severity).toBe('WARNING');
    expect(unavailable.message).toContain('nedostupný');
  });

  it('detects WBTC/BTC peg deviations accurately (<=0.75% OK, >0.75% WARNING, >1.5% CRITICAL)', () => {
    expect(evaluateWbtcPeg({ wbtcPriceUsd: 99800, btcPriceUsd: 100000 }).severity).toBe('OK');
    expect(evaluateWbtcPeg({ wbtcPriceUsd: 99000, btcPriceUsd: 100000 }).severity).toBe('WARNING'); // -1.0%
    expect(evaluateWbtcPeg({ wbtcPriceUsd: 98000, btcPriceUsd: 100000 }).severity).toBe('CRITICAL'); // -2.0%
    expect(evaluateWbtcPeg({ wbtcPriceUsd: null, btcPriceUsd: 100000 }).severity).toBe('WARNING');
  });

  it('detects sUSDS/USDS peg depegs accurately and merges Sky TVL + sUSDS peg severity', () => {
    expect(evaluateSusdsPeg({ susdsPriceUsd: 1.04 }).severity).toBe('OK');
    expect(evaluateSusdsPeg({ susdsPriceUsd: 0.996 }).severity).toBe('OK');
    expect(evaluateSusdsPeg({ susdsPriceUsd: 0.992 }).severity).toBe('WARNING');
    expect(evaluateSusdsPeg({ susdsPriceUsd: 0.98 }).severity).toBe('CRITICAL');
    expect(evaluateSusdsPeg({ susdsPriceUsd: null }).severity).toBe('WARNING');

    const tvlOk = evaluateProtocolTvl({
      protocolKey: 'sky-susds',
      protocolLabel: 'Sky / sUSDS',
      currentTvlUsd: 5000000000,
      prevTvl24hUsd: 5050000000,
    });
    const pegCrit = evaluateSusdsPeg({ susdsPriceUsd: 0.975 });
    const merged = mergeSkySusdsAlerts(tvlOk, pegCrit);
    expect(merged.severity).toBe('CRITICAL');
    expect(merged.tvl_usd).toBe(5000000000);
    expect(merged.peg_price_usd).toBe(0.975);
  });

  it('summarizes sentinel alerts and escalates overall severity correctly', () => {
    const summary = summarizeSentinelAlerts([
      evaluateProtocolTvl({
        protocolKey: 'aave-v3',
        protocolLabel: 'Aave V3',
        currentTvlUsd: 1000,
        prevTvl24hUsd: 1010,
        checkedAt: '2026-12-02T06:00:00Z',
      }),
      evaluateWbtcPeg({
        wbtcPriceUsd: 97000,
        btcPriceUsd: 100000,
        checkedAt: '2026-12-02T06:00:00Z',
      }),
    ]);

    expect(summary.overallSeverity).toBe('CRITICAL');
    expect(summary.criticalAlerts).toHaveLength(1);
    expect(summary.warningAlerts).toHaveLength(0);
    expect(summary.okCount).toBe(1);
    expect(summary.checkedCount).toBe(2);
    expect(summary.totalProtocols).toBe(5);
    expect(summary.latestCheckedAt).toBe('2026-12-02T06:00:00Z');
  });

  it('derives dynamic 5/5 OK counts from the exact 5 active monitored protocols and ignores removed 6th protocols', () => {
    expect(ACTIVE_SENTINEL_PROTOCOLS.map((p) => p.label)).toEqual([
      'Aave V3',
      'Sky / sUSDS',
      'Lido (wstETH)',
      'Pendle',
      'WBTC Peg (Arbitrum)',
    ]);

    const ts = '2026-12-03T03:00:00Z';
    const staleRemovedProtocol = {
      checked_at: ts,
      protocol_key: 'hyperliquid',
      protocol_label: 'Hyperliquid',
      tvl_usd: null,
      tvl_change_24h_pct: null,
      peg_price_usd: null,
      peg_deviation_pct: null,
      severity: 'WARNING',
      message: 'Stale removed 6th protocol',
    } as unknown as ProtocolAlertRow;

    const summary = summarizeSentinelAlerts([
      evaluateProtocolTvl({
        protocolKey: 'aave-v3-arbitrum',
        protocolLabel: 'Aave V3',
        currentTvlUsd: 12_000_000_000,
        prevTvl24hUsd: 12_100_000_000,
        checkedAt: ts,
      }),
      mergeSkySusdsAlerts(
        evaluateProtocolTvl({
          protocolKey: 'sky-susds',
          protocolLabel: 'Sky / sUSDS',
          currentTvlUsd: 5_000_000_000,
          prevTvl24hUsd: 5_010_000_000,
          checkedAt: ts,
        }),
        evaluateSusdsPeg({ susdsPriceUsd: 1.05, checkedAt: ts }),
      ),
      evaluateProtocolTvl({
        protocolKey: 'lido-wsteth',
        protocolLabel: 'Lido (wstETH)',
        currentTvlUsd: 28_000_000_000,
        prevTvl24hUsd: 28_200_000_000,
        checkedAt: ts,
      }),
      evaluateProtocolTvl({
        protocolKey: 'pendle',
        protocolLabel: 'Pendle',
        currentTvlUsd: 4_200_000_000,
        prevTvl24hUsd: 4_250_000_000,
        checkedAt: ts,
      }),
      evaluateWbtcPeg({ wbtcPriceUsd: 92050, btcPriceUsd: 92000, checkedAt: ts }),
      staleRemovedProtocol,
    ]);

    expect(summary.totalProtocols).toBe(5);
    expect(summary.checkedCount).toBe(5);
    expect(summary.okCount).toBe(5);
    expect(summary.overallSeverity).toBe('OK');
    expect(summary.alerts).toHaveLength(5);
    expect(summary.alerts.map((a) => a.protocol_label)).toEqual([
      'Aave V3',
      'Sky / sUSDS',
      'Lido (wstETH)',
      'Pendle',
      'WBTC Peg (Arbitrum)',
    ]);
  });
});
