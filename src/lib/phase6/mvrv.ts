// Phase 6 — MVRV pill = BTC price / Realized Price. Realized price comes from the free bitcoin-data.com
// endpoint already used by the market sync (mvrv_source === 'ONCHAIN'). The 200W SMA fallback is NOT an
// MVRV, so it is never shown as one: we use the last known on-chain realized price, else "—".

export interface RealizedLastKnown {
  realizedPriceUsd: number;
  at: number;
}

export type MvrvTone = 'GREEN' | 'NEUTRAL' | 'HOT';

export function mvrvTone(v: number): MvrvTone {
  if (v < 1) return 'GREEN';
  if (v <= 2.5) return 'NEUTRAL';
  return 'HOT';
}

export function pickMvrv(
  btcPriceUsd: number | null | undefined,
  realizedPriceUsd: number | null | undefined,
  source: string | null | undefined,
  last: RealizedLastKnown | null,
  nowMs: number,
): { value: number | null; isLastKnown: boolean; next: RealizedLastKnown | null } {
  const px = btcPriceUsd && btcPriceUsd > 0 ? btcPriceUsd : null;
  const liveRp = source === 'ONCHAIN' && realizedPriceUsd && realizedPriceUsd > 0 ? realizedPriceUsd : null;
  if (liveRp) {
    return { value: px ? Math.round((px / liveRp) * 100) / 100 : null, isLastKnown: false, next: { realizedPriceUsd: liveRp, at: nowMs } };
  }
  if (px && last && last.realizedPriceUsd > 0) {
    return { value: Math.round((px / last.realizedPriceUsd) * 100) / 100, isLastKnown: true, next: last };
  }
  return { value: null, isLastKnown: false, next: last };
}

export const MVRV_LS_KEY = 'btc_cycle_advisor_v1:phase6_realized_price_last_known';

export function readRealizedLastKnown(): RealizedLastKnown | null {
  try {
    const raw = localStorage.getItem(MVRV_LS_KEY);
    const v = raw ? (JSON.parse(raw) as RealizedLastKnown) : null;
    return v && v.realizedPriceUsd > 0 ? v : null;
  } catch {
    return null;
  }
}

export function writeRealizedLastKnown(v: RealizedLastKnown | null): void {
  try {
    if (v && v.realizedPriceUsd > 0) localStorage.setItem(MVRV_LS_KEY, JSON.stringify(v));
  } catch {
    /* storage full / private mode */
  }
}
