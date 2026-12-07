import { describe, expect, it } from 'vitest';
import { buildPendingTelegramAlerts } from '@/lib/telegramAlertEngine';

describe('telegramAlertEngine — 6 Triggers & Deduplication (Phase 4.7)', () => {
  it('generates all 6 Slovak alert categories with correct severities', () => {
    const alerts = buildPendingTelegramAlerts({
      protocolAlerts: [
        {
          checked_at: '2026-12-02T06:00:00Z',
          protocol_key: 'aave-v3-arbitrum',
          protocol_label: 'Aave V3',
          tvl_usd: 7000000000,
          tvl_change_24h_pct: -28.5,
          peg_price_usd: null,
          peg_deviation_pct: null,
          severity: 'CRITICAL',
          message: 'EXPLOIT SENTINEL: prudký 24h odliv TVL',
        },
      ],
      aaveBorrowApy: 11.8,
      expiredLimitsCount: 2,
      currentZone: 'DEEP_VALUE',
      previousZone: 'NEUTRAL_HOLD',
      skimLockActive: true,
      pendingSolanaBridgeUsd: 650,
      recentLogs24h: [],
      now: new Date('2026-12-02T12:00:00Z'),
    });

    const keys = alerts.map((a) => a.alertKey);
    expect(keys).toEqual([
      'CRITICAL:aave-v3-arbitrum',
      'HIGH_AAVE_APY',
      'EXPIRED_LIMITS',
      'ZONE_CHANGE:DEEP_VALUE',
      'SKIM_LOCK',
      'SOLANA_BRIDGE_READY',
    ]);
    expect(alerts[0].severity).toBe('CRITICAL');
    expect(alerts[1].severity).toBe('WARNING');
    expect(alerts[2].severity).toBe('INFO');
  });

  it('deduplicates INFO/WARNING for 24h and CRITICAL for 6h', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const baseInput = {
      protocolAlerts: [
        {
          checked_at: '2026-12-02T12:00:00Z',
          protocol_key: 'wbtc-peg' as const,
          protocol_label: 'WBTC Peg',
          tvl_usd: null,
          tvl_change_24h_pct: null,
          peg_price_usd: 97000,
          peg_deviation_pct: -3.0,
          severity: 'CRITICAL' as const,
          message: 'DEPEG ALERT',
        },
      ],
      aaveBorrowApy: 12.1,
      expiredLimitsCount: 0,
      currentZone: null,
      previousZone: null,
      skimLockActive: false,
      pendingSolanaBridgeUsd: 0,
      now,
    };

    // 7h ago: CRITICAL re-notifies (>6h), WARNING stays suppressed (<24h)
    const after7h = buildPendingTelegramAlerts({
      ...baseInput,
      recentLogs24h: [
        {
          sent_at: '2026-12-02T05:00:00Z',
          alert_key: 'CRITICAL:wbtc-peg',
          severity: 'CRITICAL',
          message: 'prev',
          delivery_status: 'SENT',
        },
        {
          sent_at: '2026-12-02T05:00:00Z',
          alert_key: 'HIGH_AAVE_APY',
          severity: 'WARNING',
          message: 'prev',
          delivery_status: 'SENT',
        },
      ],
    });
    expect(after7h.map((a) => a.alertKey)).toEqual(['CRITICAL:wbtc-peg']);

    // 3h ago: both suppressed
    const after3h = buildPendingTelegramAlerts({
      ...baseInput,
      recentLogs24h: [
        {
          sent_at: '2026-12-02T09:00:00Z',
          alert_key: 'CRITICAL:wbtc-peg',
          severity: 'CRITICAL',
          message: 'prev',
          delivery_status: 'SENT',
        },
        {
          sent_at: '2026-12-02T09:00:00Z',
          alert_key: 'HIGH_AAVE_APY',
          severity: 'WARNING',
          message: 'prev',
          delivery_status: 'SENT',
        },
      ],
    });
    expect(after3h).toHaveLength(0);

    // 25h ago: both allowed again
    const after25h = buildPendingTelegramAlerts({
      ...baseInput,
      recentLogs24h: [
        {
          sent_at: '2026-12-01T11:00:00Z',
          alert_key: 'CRITICAL:wbtc-peg',
          severity: 'CRITICAL',
          message: 'prev',
          delivery_status: 'SENT',
        },
        {
          sent_at: '2026-12-01T11:00:00Z',
          alert_key: 'HIGH_AAVE_APY',
          severity: 'WARNING',
          message: 'prev',
          delivery_status: 'SENT',
        },
      ],
    });
    expect(after25h.map((a) => a.alertKey)).toEqual(['CRITICAL:wbtc-peg', 'HIGH_AAVE_APY']);
  });
});
