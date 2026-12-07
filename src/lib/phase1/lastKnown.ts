// Phase 1 — last-known-value cache: a live value that disappears (API down, market closed)
// falls back to the last valid one, never to 0.

export interface LastKnown<T = number> {
  value: T;
  ts: number;
}

export function pickLiveOrLastKnown(
  live: number | null | undefined,
  last: LastKnown | null | undefined,
  nowMs = Date.now(),
): { value: number | null; isLastKnown: boolean; next: LastKnown | null; ageH: number | null } {
  if (typeof live === 'number' && Number.isFinite(live) && live > 0) {
    return { value: live, isLastKnown: false, next: { value: live, ts: nowMs }, ageH: 0 };
  }
  if (last && Number.isFinite(last.value) && last.value > 0) {
    return { value: last.value, isLastKnown: true, next: last, ageH: Math.round(((nowMs - last.ts) / 3_600_000) * 10) / 10 };
  }
  return { value: null, isLastKnown: false, next: last ?? null, ageH: null };
}

const KEY = 'phase1_last_known_v1';

export function readLastKnown(): Record<string, LastKnown> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, LastKnown>;
  } catch {
    return {};
  }
}

export function writeLastKnown(map: Record<string, LastKnown>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // ignore quota
  }
}

/**
 * Phase 4 — single mNAV fallback for every consumer (telemetry pill, MSTRx scoring, rotations, export):
 * a live mNAV ≤ 0 / null (NASDAQ closed, API gap) is replaced by the last valid one, flagged as last known.
 */
export function applyMnavFallback<M extends { mstr_mnav: number | null; mstr_mnav_is_last_known?: boolean }>(
  market: M | null,
  last: LastKnown | null,
  nowMs = Date.now(),
): { market: M | null; next: LastKnown | null; isLastKnown: boolean } {
  if (!market) return { market, next: last, isLastKnown: false };
  const pick = pickLiveOrLastKnown(market.mstr_mnav, last, nowMs);
  return { market: { ...market, mstr_mnav: pick.value, mstr_mnav_is_last_known: pick.isLastKnown }, next: pick.next, isLastKnown: pick.isLastKnown };
}

/** "1.12×" or "1.12× (posl. známa)"; "—" when no valid value was ever seen. Never "0.00×". */
export function formatMnav(value: number | null | undefined, isLastKnown?: boolean): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '—';
  return `${value.toFixed(2)}×${isLastKnown ? ' (posl. známa)' : ''}`;
}

/** Newest persisted last-known mNAV across advisor sessions (for legacy panels outside the advisor hook). */
export function readMnavLastKnownAny(): LastKnown | null {
  let best: LastKnown | null = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.endsWith('phase1_mnav_last_known')) continue;
      const v = JSON.parse(localStorage.getItem(k) ?? 'null') as LastKnown | null;
      if (v && v.value > 0 && (!best || v.ts > best.ts)) best = v;
    }
  } catch {
    // ignore
  }
  return best;
}
