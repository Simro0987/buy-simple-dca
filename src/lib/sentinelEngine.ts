import type { ProtocolAlertRow, ProtocolKey, SentinelSeverity } from '@/lib/advisorAssets';

export interface ActiveSentinelProtocolDef {
  key: ProtocolKey;
  label: string;
}

/**
 * Exact set of active protocols monitored by Exploit Sentinel (5 checks total).
 * UI counters (e.g. `5/5 OK`) derive dynamically from this list.
 */
export const ACTIVE_SENTINEL_PROTOCOLS: readonly ActiveSentinelProtocolDef[] = [
  { key: 'aave-v3-arbitrum', label: 'Aave V3' },
  { key: 'sky-susds', label: 'Sky / sUSDS' },
  { key: 'lido-wsteth', label: 'Lido (wstETH)' },
  { key: 'pendle', label: 'Pendle' },
  { key: 'wbtc-peg', label: 'WBTC Peg (Arbitrum)' },
] as const;

const ACTIVE_SENTINEL_KEY_SET = new Set<ProtocolKey>(
  ACTIVE_SENTINEL_PROTOCOLS.map((p) => p.key),
);

const LEGACY_SENTINEL_KEY_MAP: Record<string, ProtocolKey> = {
  'aave-v3': 'aave-v3-arbitrum',
  'aave-v3-arbitrum': 'aave-v3-arbitrum',
  'sky-susds': 'sky-susds',
  lido: 'lido-wsteth',
  'lido-wsteth': 'lido-wsteth',
  pendle: 'pendle',
  'wbtc-peg': 'wbtc-peg',
};

const LABEL_BY_PROTOCOL_KEY: Record<ProtocolKey, string> = Object.fromEntries(
  ACTIVE_SENTINEL_PROTOCOLS.map((p) => [p.key, p.label]),
) as Record<ProtocolKey, string>;

export function normalizeSentinelProtocolKey(rawKey: string): ProtocolKey | null {
  const mapped = LEGACY_SENTINEL_KEY_MAP[String(rawKey ?? '').trim().toLowerCase()];
  return mapped && ACTIVE_SENTINEL_KEY_SET.has(mapped) ? mapped : null;
}

export interface ProtocolTvlInput {
  protocolKey: Exclude<ProtocolKey, 'wbtc-peg'> | 'aave-v3' | 'lido';
  protocolLabel: string;
  currentTvlUsd: number | null;
  prevTvl24hUsd?: number | null;
  change24hPct?: number | null;
  checkedAt?: string;
}

export interface WbtcPegInput {
  wbtcPriceUsd: number | null;
  btcPriceUsd: number | null;
  checkedAt?: string;
}

export interface SusdsPegInput {
  susdsPriceUsd: number | null;
  prevSusds24hUsd?: number | null;
  checkedAt?: string;
}

export interface SentinelSummary {
  overallSeverity: SentinelSeverity;
  alerts: ProtocolAlertRow[];
  criticalAlerts: ProtocolAlertRow[];
  warningAlerts: ProtocolAlertRow[];
  okCount: number;
  checkedCount: number;
  totalProtocols: number;
  latestCheckedAt: string | null;
}

/**
 * Evaluates 24h protocol TVL stability.
 * NEVER returns false OK when API data is missing or invalid.
 */
export function evaluateProtocolTvl(input: ProtocolTvlInput): ProtocolAlertRow {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const canonicalKey = normalizeSentinelProtocolKey(input.protocolKey) ?? 'aave-v3-arbitrum';
  const currentTvl =
    input.currentTvlUsd !== null && Number.isFinite(input.currentTvlUsd) && input.currentTvlUsd > 0
      ? input.currentTvlUsd
      : null;

  if (currentTvl === null) {
    return {
      checked_at: checkedAt,
      protocol_key: canonicalKey,
      protocol_label: input.protocolLabel,
      tvl_usd: null,
      tvl_change_24h_pct: null,
      peg_price_usd: null,
      peg_deviation_pct: null,
      severity: 'WARNING',
      message: 'Sentinel nedostupný — overiť TVL ručne',
    };
  }

  let derivedChangePct: number | null = null;
  if (input.change24hPct !== undefined && input.change24hPct !== null && Number.isFinite(input.change24hPct)) {
    derivedChangePct = Number(input.change24hPct.toFixed(2));
  } else if (
    input.prevTvl24hUsd !== undefined &&
    input.prevTvl24hUsd !== null &&
    Number.isFinite(input.prevTvl24hUsd) &&
    input.prevTvl24hUsd > 0
  ) {
    derivedChangePct = Number((((currentTvl - input.prevTvl24hUsd) / input.prevTvl24hUsd) * 100).toFixed(2));
  }

  let severity: SentinelSeverity = 'OK';
  let message = derivedChangePct === null ? 'TVL v norme (zachytená východisková snímka)' : 'TVL v norme';

  if (derivedChangePct !== null && derivedChangePct < -20) {
    severity = 'CRITICAL';
    message = 'EXPLOIT SENTINEL: prudký 24h odliv TVL — okamžite preveriť výber!';
  } else if (derivedChangePct !== null && derivedChangePct < -10) {
    severity = 'WARNING';
    message = 'Pozor: zvýšený 24h pokles TVL protokolu';
  }

  return {
    checked_at: checkedAt,
    protocol_key: canonicalKey,
    protocol_label: input.protocolLabel,
    tvl_usd: Number(currentTvl.toFixed(2)),
    tvl_change_24h_pct: derivedChangePct,
    peg_price_usd: null,
    peg_deviation_pct: null,
    severity,
    message,
  };
}

/**
 * Evaluates Arbitrum WBTC peg deviation against live spot BTC.
 */
export function evaluateWbtcPeg(input: WbtcPegInput): ProtocolAlertRow {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const wbtc =
    input.wbtcPriceUsd !== null && Number.isFinite(input.wbtcPriceUsd) && input.wbtcPriceUsd > 0
      ? input.wbtcPriceUsd
      : null;
  const btc =
    input.btcPriceUsd !== null && Number.isFinite(input.btcPriceUsd) && input.btcPriceUsd > 0
      ? input.btcPriceUsd
      : null;

  if (wbtc === null || btc === null) {
    return {
      checked_at: checkedAt,
      protocol_key: 'wbtc-peg',
      protocol_label: 'WBTC Peg (Arbitrum)',
      tvl_usd: null,
      tvl_change_24h_pct: null,
      peg_price_usd: wbtc,
      peg_deviation_pct: null,
      severity: 'WARNING',
      message: 'Chýbajú dáta pre kontrolu WBTC pegu — overiť ručne',
    };
  }

  const deviationPct = Number((((wbtc - btc) / btc) * 100).toFixed(3));
  const absDev = Math.abs(deviationPct);

  let severity: SentinelSeverity = 'OK';
  let message = 'WBTC peg v norme';

  if (absDev > 1.5) {
    severity = 'CRITICAL';
    message = 'DEPEG ALERT: WBTC sa odchýlil od spot BTC o viac než 1,5 %!';
  } else if (absDev > 0.75) {
    severity = 'WARNING';
    message = 'Zvýšená odchýlka WBTC voči spot BTC';
  }

  return {
    checked_at: checkedAt,
    protocol_key: 'wbtc-peg',
    protocol_label: 'WBTC Peg (Arbitrum)',
    tvl_usd: null,
    tvl_change_24h_pct: null,
    peg_price_usd: Number(wbtc.toFixed(2)),
    peg_deviation_pct: deviationPct,
    severity,
    message,
  };
}

/**
 * Evaluates Sky Savings USDS (sUSDS) yield-bearing stablecoin peg & 24h stability.
 */
export function evaluateSusdsPeg(input: SusdsPegInput): ProtocolAlertRow {
  const checkedAt = input.checkedAt ?? new Date().toISOString();
  const price =
    input.susdsPriceUsd !== null && Number.isFinite(input.susdsPriceUsd) && input.susdsPriceUsd > 0
      ? input.susdsPriceUsd
      : null;

  if (price === null) {
    return {
      checked_at: checkedAt,
      protocol_key: 'sky-susds',
      protocol_label: 'Sky / sUSDS',
      tvl_usd: null,
      tvl_change_24h_pct: null,
      peg_price_usd: null,
      peg_deviation_pct: null,
      severity: 'WARNING',
      message: 'Chýba cena sUSDS — overiť ručne',
    };
  }

  const prev =
    input.prevSusds24hUsd !== undefined &&
    input.prevSusds24hUsd !== null &&
    Number.isFinite(input.prevSusds24hUsd) &&
    input.prevSusds24hUsd > 0
      ? input.prevSusds24hUsd
      : null;

  const drop24hPct = prev !== null ? Number((((price - prev) / prev) * 100).toFixed(3)) : null;

  let severity: SentinelSeverity = 'OK';
  let message = 'sUSDS krytie a kurz v norme';

  if (price < 0.985 || (drop24hPct !== null && drop24hPct < -1.5)) {
    severity = 'CRITICAL';
    message = 'DEPEG ALERT: sUSDS klesol pod $0,985 alebo stratil viac než 1,5 % za 24h!';
  } else if (price < 0.995 || (drop24hPct !== null && drop24hPct < -0.75)) {
    severity = 'WARNING';
    message = 'Mierny pokles kurzu sUSDS — sledovať';
  }

  return {
    checked_at: checkedAt,
    protocol_key: 'sky-susds',
    protocol_label: 'Sky / sUSDS',
    tvl_usd: null,
    tvl_change_24h_pct: null,
    peg_price_usd: Number(price.toFixed(4)),
    peg_deviation_pct: drop24hPct,
    severity,
    message,
  };
}

/**
 * Combines TVL alert and peg alert for sky-susds, escalating to the higher severity.
 */
export function mergeSkySusdsAlerts(tvlAlert: ProtocolAlertRow, pegAlert: ProtocolAlertRow): ProtocolAlertRow {
  const rank: Record<SentinelSeverity, number> = { OK: 0, WARNING: 1, CRITICAL: 2 };
  const worst = rank[pegAlert.severity] >= rank[tvlAlert.severity] ? pegAlert : tvlAlert;
  const combinedMessage =
    tvlAlert.severity === 'OK' && pegAlert.severity === 'OK'
      ? 'Sky TVL aj kurz sUSDS v norme'
      : worst.severity === pegAlert.severity && tvlAlert.severity !== 'OK' && pegAlert.message !== tvlAlert.message
        ? `${pegAlert.message} · ${tvlAlert.message}`
        : worst.message;

  return {
    checked_at: pegAlert.checked_at || tvlAlert.checked_at,
    protocol_key: 'sky-susds',
    protocol_label: 'Sky / sUSDS',
    tvl_usd: tvlAlert.tvl_usd,
    tvl_change_24h_pct: tvlAlert.tvl_change_24h_pct,
    peg_price_usd: pegAlert.peg_price_usd,
    peg_deviation_pct: pegAlert.peg_deviation_pct,
    severity: worst.severity,
    message: combinedMessage,
  };
}

export function summarizeSentinelAlerts(alerts: ProtocolAlertRow[]): SentinelSummary {
  const latestByKey = new Map<ProtocolKey, ProtocolAlertRow>();
  for (const row of alerts) {
    const canonicalKey = normalizeSentinelProtocolKey(row.protocol_key);
    if (!canonicalKey) continue; // Ignore stale/removed protocols (e.g. hyperliquid)
    const normalizedRow: ProtocolAlertRow = {
      ...row,
      protocol_key: canonicalKey,
      protocol_label: LABEL_BY_PROTOCOL_KEY[canonicalKey],
    };
    const existing = latestByKey.get(canonicalKey);
    if (
      !existing ||
      new Date(normalizedRow.checked_at).getTime() >= new Date(existing.checked_at).getTime()
    ) {
      latestByKey.set(canonicalKey, normalizedRow);
    }
  }

  const activeAlerts: ProtocolAlertRow[] = [];
  for (const def of ACTIVE_SENTINEL_PROTOCOLS) {
    const match = latestByKey.get(def.key);
    if (match) activeAlerts.push(match);
  }

  const criticalAlerts = activeAlerts.filter((a) => a.severity === 'CRITICAL');
  const warningAlerts = activeAlerts.filter((a) => a.severity === 'WARNING');
  const okCount = activeAlerts.filter((a) => a.severity === 'OK').length;
  const totalProtocols = ACTIVE_SENTINEL_PROTOCOLS.length;
  const checkedCount = activeAlerts.length;
  const overallSeverity: SentinelSeverity =
    criticalAlerts.length > 0 ? 'CRITICAL' : warningAlerts.length > 0 ? 'WARNING' : 'OK';

  let latestCheckedAt: string | null = null;
  for (const a of activeAlerts) {
    if (!latestCheckedAt || new Date(a.checked_at).getTime() > new Date(latestCheckedAt).getTime()) {
      latestCheckedAt = a.checked_at;
    }
  }

  return {
    overallSeverity,
    alerts: activeAlerts,
    criticalAlerts,
    warningAlerts,
    okCount,
    checkedCount,
    totalProtocols,
    latestCheckedAt,
  };
}
