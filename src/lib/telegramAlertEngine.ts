import type { AlertNotificationLogRow, ProtocolAlertRow } from '@/lib/advisorAssets';

export interface PendingTelegramAlert {
  alertKey: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
}

export interface BuildTelegramAlertsInput {
  protocolAlerts: ProtocolAlertRow[];
  aaveBorrowApy: number | null;
  expiredLimitsCount: number;
  currentZone: string | null;
  previousZone: string | null;
  skimLockActive: boolean;
  /** Phase 6: Aave LTV > target → no collateral withdrawal advice */
  skimWithdrawPaused?: boolean;
  pendingSolanaBridgeUsd: number;
  recentLogs24h: AlertNotificationLogRow[];
  now?: Date;
}

const HOURS_24_MS = 24 * 3600 * 1000;
const HOURS_6_MS = 6 * 3600 * 1000;

function wasRecentlySent(
  logs: AlertNotificationLogRow[],
  alertKey: string,
  windowMs: number,
  nowMs: number,
): boolean {
  return logs.some((log) => {
    if (log.alert_key !== alertKey || log.delivery_status !== 'SENT') return false;
    const ts = new Date(log.sent_at).getTime();
    if (!Number.isFinite(ts)) return false;
    return nowMs - ts >= 0 && nowMs - ts < windowMs;
  });
}

/**
 * Deterministic evaluator for the 6 BTC Advisor Telegram alert triggers
 * with 24h anti-spam deduplication (6h re-notify window for unresolved CRITICAL alerts).
 */
export function buildPendingTelegramAlerts(input: BuildTelegramAlertsInput): PendingTelegramAlert[] {
  const nowMs = (input.now ?? new Date()).getTime();
  const candidates: PendingTelegramAlert[] = [];

  // 1. Any protocol_alerts row with severity === 'CRITICAL'
  for (const alert of input.protocolAlerts) {
    if (alert.severity === 'CRITICAL') {
      candidates.push({
        alertKey: `CRITICAL:${alert.protocol_key}`,
        severity: 'CRITICAL',
        message: `CRITICAL [${alert.protocol_label}]: ${alert.message}`,
      });
    }
  }

  // 2. High Aave V3 USDC Variable Borrow APY (> 10.0%)
  if (input.aaveBorrowApy !== null && Number.isFinite(input.aaveBorrowApy) && input.aaveBorrowApy > 10.0) {
    const formattedApy = input.aaveBorrowApy.toFixed(2).replace('.', ',');
    candidates.push({
      alertKey: 'HIGH_AAVE_APY',
      severity: 'WARNING',
      message: `VYSOKÝ ÚROK AAVE: ${formattedApy} % — skontroluj stiahnutie páky na 1,0×`,
    });
  }

  // 3. Expired 7D Limit Orders
  if (input.expiredLimitsCount > 0) {
    candidates.push({
      alertKey: 'EXPIRED_LIMITS',
      severity: 'INFO',
      message: `Expirované 7D limity: ${input.expiredLimitsCount} ks — vráť USD do Hotovostnej rezervy`,
    });
  }

  // 4. S_BTC Cyclical Zone Change
  if (input.previousZone && input.currentZone && input.currentZone !== input.previousZone) {
    candidates.push({
      alertKey: `ZONE_CHANGE:${input.currentZone}`,
      severity: 'INFO',
      message: `Zmena cyklickej zóny S_BTC: ${input.previousZone} → ${input.currentZone}`,
    });
  }

  // 5. Core BTC SKIM & LOCK (> 38% ARB WBTC)
  if (input.skimLockActive) {
    candidates.push({
      alertKey: 'SKIM_LOCK',
      severity: 'WARNING',
      message: input.skimWithdrawPaused
        ? 'SKIM & LOCK: Výber z Aave pozastavený (LTV nad cieľom) — na vyrovnanie 67/33 smeruj nové týždenné DCA nákupy priamo do Cold Storage.'
        : 'SKIM & LOCK: ARB WBTC presiahol 38 % Core BTC — presuň prebytok do Cold Storage',
    });
  }

  // 6. Solana Batch Bridge Ready ($500+)
  if (Number.isFinite(input.pendingSolanaBridgeUsd) && input.pendingSolanaBridgeUsd >= 500) {
    const rounded = Math.round(input.pendingSolanaBridgeUsd);
    candidates.push({
      alertKey: 'SOLANA_BRIDGE_READY',
      severity: 'INFO',
      message: `Pripravený dávkový bridge na Solanu: $${rounded} — nakúp GLDx/SPYx/BRK.Bx počas hodín NYSE`,
    });
  }

  // Anti-spam deduplication: 24h for INFO/WARNING, 6h for CRITICAL
  const pending: PendingTelegramAlert[] = [];
  const seenKeys = new Set<string>();

  for (const item of candidates) {
    if (seenKeys.has(item.alertKey)) continue;
    seenKeys.add(item.alertKey);

    const cooldownMs = item.severity === 'CRITICAL' ? HOURS_6_MS : HOURS_24_MS;
    if (!wasRecentlySent(input.recentLogs24h, item.alertKey, cooldownMs, nowMs)) {
      pending.push(item);
    }
  }

  return pending;
}
