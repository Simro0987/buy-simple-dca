// Phase 8.5 — one RWA view for the watchlist and the RWA engine: same universe (rwa-universe.json), same ranking,
// same MoS and "kupuj pod" (valueRwa). "v zóne" only when price ≤ kupuj pod.
import { CORE_AKCIE as CORE, rankRwa, valueRwa, bestRoute, type RwaMacroFile, type RwaToken } from '@/lib/phase8/rwaEngine';
import type { WatchItem } from '@/engines/discoveryEngine';

export interface RwaWatchRow {
  symbol: string;
  network: string;
  priceUsd: number | null;
  entryPriceUsd: number | null;
  mosPct: number | null;
  score: number;
  inZone: boolean;
  aboveLimitPct: number | null;
  noteSk: string;
  sourceSk: string;
}

export const isRwaSymbol = (s: string) => /x$/.test(s) || s === 'bCSPX';

export function inBuyZone(priceUsd: number | null | undefined, entryPriceUsd: number | null | undefined): boolean {
  return typeof priceUsd === 'number' && typeof entryPriceUsd === 'number' && entryPriceUsd > 0 && priceUsd > 0 && priceUsd <= entryPriceUsd;
}

export function buildRwaWatchRows(tokens: readonly RwaToken[], livePx: Record<string, number>, macro: RwaMacroFile | null): RwaWatchRow[] {
  // same gates + score as the engine ranking (Core Akcie members listed separately — the watchlist is per token)
  const eligible = new Set(rankRwa(tokens, livePx, macro).map((r) => r.t.symbol));
  for (const t of tokens) if ((CORE as readonly string[]).includes(t.symbol) && bestRoute(t)) eligible.add(t.symbol);
  const rows: RwaWatchRow[] = [];
  const push = (t: RwaToken, score: number | null) => {
    const px = livePx[t.symbol] ?? t.priceUsd;
    const v = valueRwa(t, px, macro);
    const entry = v.entryPriceUsd ?? null;
    const route = bestRoute(t);
    rows.push({
      symbol: t.symbol,
      network: route?.chain ?? 'SOLANA',
      priceUsd: px ?? null,
      entryPriceUsd: entry,
      mosPct: v.mosPct,
      score: score ?? v.score,
      inZone: inBuyZone(px, entry),
      aboveLimitPct: px && entry ? (px / entry - 1) * 100 : null,
      noteSk: v.reasonSk.replace(/ · VIX .*$/, ""),
      sourceSk: `${t.fundamentals?.source ?? 'RWA'} · RWA univerzum`,
    });
  };
  for (const t of tokens) if (eligible.has(t.symbol)) push(t, null);
  return rows.sort((a, b) => b.score - a.score);
}

/** Non-RWA watch items (crypto) keep their discovery values; zone is still price ≤ kupuj pod. */
export function cryptoWatchInZone(w: Pick<WatchItem, 'priceUsd' | 'entryPriceUsd'>): boolean {
  return inBuyZone(w.priceUsd, w.entryPriceUsd);
}
