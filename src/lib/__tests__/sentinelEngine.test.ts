import { describe, expect, it } from 'vitest';
import {
  evaluateProtocolTvl,
  evaluateSusdsPeg,
  evaluateWbtcPeg,
  mergeSkySusdsAlerts,
  summarizeSentinelAlerts,
} from '@/lib/sentinelEngine';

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
    expect(summary.latestCheckedAt).toBe('2026-12-02T06:00:00Z');
  });
});
