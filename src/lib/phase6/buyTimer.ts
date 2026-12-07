// Phase 6 — dynamic buy timer for "ČO ROBIŤ DNES" (base rhythm: weekly on Monday).
// Continuous scores (0–1) from live 14D RSI, 7D BTC change and distance to the weekly S1 pivot;
// discrete output is only the 4 user-facing states.
import { interpolate } from '@/lib/phase1/curves';

export type BuyTimerState = 'BUY_NOW' | 'MONDAY_OK' | 'DELAY' | 'PAUSE';

export const BUY_TIMER_HEADLINES_SK: Record<BuyTimerState, string> = {
  BUY_NOW: 'NEČAKAJ NA PONDELOK — KÚP TERAZ',
  MONDAY_OK: 'PONDELOK OK — ŠTANDARDNÝ NÁKUP',
  DELAY: 'ODLOŽ NÁKUP (NENAKUPUJ V PONDELOK)',
  PAUSE: 'TERAZ NENAKUPUJ (PAUZA)',
};

export const BUY_TIMER_PAUSE_S = 70;
export const SCORE_TRIGGER = 0.6;

export interface BuyTimerInput {
  sBtc: number;
  rsi14d: number | null;
  change7dPct: number | null;
  priceUsd: number | null;
  s1SupportUsd: number | null;
  nyseOpen: boolean;
  /** this week's plan contains stock / ETF tokens */
  hasStockOrders: boolean;
  /** Monday in Europe/Bratislava */
  isMonday: boolean;
}

export interface BuyTimerResult {
  state: BuyTimerState;
  headlineSk: string;
  reasonsSk: string[];
  buyNowScore: number;
  overheatScore: number;
  distToS1Pct: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function evaluateBuyTimer(i: BuyTimerInput): BuyTimerResult {
  const dist = i.priceUsd && i.s1SupportUsd && i.s1SupportUsd > 0 ? r2(((i.priceUsd - i.s1SupportUsd) / i.s1SupportUsd) * 100) : null;
  const dipScore = i.change7dPct !== null ? interpolate([[-15, 1], [-7, 0.6], [-2, 0]], i.change7dPct) : 0;
  const s1Score = dist !== null ? interpolate([[0, 1], [1.5, 0.6], [5, 0]], dist) : 0;
  const rsiLow = i.rsi14d !== null ? interpolate([[25, 1], [32, 0.6], [42, 0]], i.rsi14d) : 0;
  const buyNowScore = r2(Math.max(dipScore, s1Score, rsiLow));
  const rsiHot = i.rsi14d !== null ? interpolate([[62, 0], [70, 0.6], [80, 1]], i.rsi14d) : 0;
  const pump = i.change7dPct !== null ? interpolate([[5, 0], [10, 0.6], [18, 1]], i.change7dPct) : 0;
  const overheatScore = r2(Math.max(rsiHot, pump));

  const facts: string[] = [];
  if (i.rsi14d !== null) facts.push(`14D RSI ${i.rsi14d.toFixed(1)}`);
  if (i.change7dPct !== null) facts.push(`7D ${i.change7dPct >= 0 ? '+' : ''}${i.change7dPct.toFixed(1)} %`);
  if (dist !== null) facts.push(`od S1 ${dist >= 0 ? '+' : ''}${dist.toFixed(1)} %`);
  const factLine = facts.length ? facts.join(' · ') : 'technické dáta zatiaľ nedostupné';

  let state: BuyTimerState;
  const reasons: string[] = [];
  if (i.sBtc > BUY_TIMER_PAUSE_S) {
    state = 'PAUSE';
    reasons.push(`Prehriaty trh: S_BTC ${i.sBtc.toFixed(1)} > ${BUY_TIMER_PAUSE_S} — týždenný vklad presmeruj do rezervy sUSDS.`);
  } else if (buyNowScore >= SCORE_TRIGGER) {
    state = 'BUY_NOW';
    reasons.push(
      i.isMonday ? 'Ostrý pokles / cena pri S1 supporte — kúp dnes (Market + 7D Limit).' : 'Ostrý pokles / cena pri S1 supporte ešte pred pondelkom — kúp teraz, pondelkový nákup tým nahradíš.',
    );
  } else if (overheatScore >= SCORE_TRIGGER) {
    state = 'DELAY';
    reasons.push('Krátkodobo prepálený rast — počkaj 1–3 dni alebo daj len 7D Limit.');
  } else if (i.hasStockOrders && !i.nyseOpen && i.isMonday) {
    state = 'DELAY';
    reasons.push('NYSE zatvorená — akcie/ETF kúp po otvorení (15:30–22:00 SEČ) alebo daj 7D Limit; krypto môžeš.');
  } else {
    state = 'MONDAY_OK';
    reasons.push('Bežné podmienky — pondelkový nákup: Market + 7D Limit.');
  }
  reasons.push(`${factLine} · skóre kúpy ${buyNowScore.toFixed(2)} / prehriatie ${overheatScore.toFixed(2)} (prah ${SCORE_TRIGGER})`);
  return { state, headlineSk: BUY_TIMER_HEADLINES_SK[state], reasonsSk: reasons, buyNowScore, overheatScore, distToS1Pct: dist };
}

export function isMondayInZone(now: Date, timeZone = 'Europe/Bratislava'): boolean {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now) === 'Mon';
}
