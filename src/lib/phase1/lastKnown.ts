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
