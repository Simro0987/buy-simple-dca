// Phase 10 — thesis semaphore per position, computed automatically from data. Advisory only.
// Temperature 0–100 (higher = hotter / more reasons to watch). Rules (additive, capped at 100):
//  Valuation (stocks/RWA with kupuj pod): price ≤ kupuj pod → +0; above kupuj pod: +min(30, 1.5 × % above);
//    MoS < 0 → +15.
//  Drawdown vs WACB: −10…−25 % → +15; < −25 % → +30. Gain > +50 % in hot cycle (S_BTC > 65) → +10.
//  Fundamentals deterioration: last-quarter revenue YoY < 0 → +10; < −10 % → +20; FCF TTM < 0 → +10; ROE < 0 → +10.
//  Peg (sUSDS / stable vault assets): depeg → temperature 100.
//  Crypto fee momentum ≤ −30 % → +10.
// 🟢 ≤ 25 · 🟡 26–59 · 🔴 ≥ 60 (or depeg / user invalidation flagged manually is not automated).

export type SemaforLevel = 'GREEN' | 'YELLOW' | 'RED';

export interface SemaforInput {
  symbol: string;
  priceUsd: number | null;
  wacbUsd: number | null;
  entryPriceUsd?: number | null;
  mosPct?: number | null;
  sBtc: number;
  revenueYoYPct?: number | null;
  fcfTtmUsd?: number | null;
  roePct?: number | null;
  depeg?: boolean;
  feeMomentumPct?: number | null;
}

export interface SemaforResult {
  level: SemaforLevel;
  emoji: '🟢' | '🟡' | '🔴';
  labelSk: string;
  temperature: number;
  bar: string;
  reasonsSk: string[];
  broken: boolean;
}

export function temperatureBar(t: number): string {
  const filled = Math.max(0, Math.min(10, Math.round(t / 10)));
  return `${'█'.repeat(filled)}${'░'.repeat(10 - filled)} ${Math.round(t)}/100`;
}

export function evaluateSemafor(i: SemaforInput): SemaforResult {
  const reasons: string[] = [];
  let t = 0;
  if (i.depeg) {
    t = 100;
    reasons.push('Depeg stablecoinu');
  }
  if (i.priceUsd && i.entryPriceUsd && i.entryPriceUsd > 0 && i.priceUsd > i.entryPriceUsd) {
    const above = (i.priceUsd / i.entryPriceUsd - 1) * 100;
    t += Math.min(30, 1.5 * above);
    reasons.push(`${above.toFixed(1)} % nad kupuj pod`);
  }
  if (i.mosPct !== null && i.mosPct !== undefined && i.mosPct < 0) {
    t += 15;
    reasons.push(`MoS ${i.mosPct.toFixed(0)} %`);
  }
  if (i.priceUsd && i.wacbUsd && i.wacbUsd > 0) {
    const pnl = (i.priceUsd / i.wacbUsd - 1) * 100;
    if (pnl < -25) {
      t += 30;
      reasons.push(`Drawdown ${pnl.toFixed(1)} % vs WACB`);
    } else if (pnl <= -10) {
      t += 15;
      reasons.push(`Pokles ${pnl.toFixed(1)} % vs WACB`);
    } else if (pnl > 50 && i.sBtc > 65) {
      t += 10;
      reasons.push(`Zisk +${pnl.toFixed(0)} % v horúcom cykle`);
    }
  }
  if (i.revenueYoYPct !== null && i.revenueYoYPct !== undefined && i.revenueYoYPct < 0) {
    t += i.revenueYoYPct < -10 ? 20 : 10;
    reasons.push(`Tržby ${i.revenueYoYPct.toFixed(1)} % r/r`);
  }
  if (i.fcfTtmUsd !== null && i.fcfTtmUsd !== undefined && i.fcfTtmUsd < 0) {
    t += 10;
    reasons.push('Záporný FCF');
  }
  if (i.roePct !== null && i.roePct !== undefined && i.roePct < 0) {
    t += 10;
    reasons.push('Záporné ROE');
  }
  if (i.feeMomentumPct !== null && i.feeMomentumPct !== undefined && i.feeMomentumPct <= -30) {
    t += 10;
    reasons.push(`Fee momentum ${i.feeMomentumPct.toFixed(0)} %`);
  }
  t = Math.round(Math.max(0, Math.min(100, t)));
  const level: SemaforLevel = t >= 60 ? 'RED' : t > 25 ? 'YELLOW' : 'GREEN';
  return {
    level,
    emoji: level === 'RED' ? '🔴' : level === 'YELLOW' ? '🟡' : '🟢',
    labelSk: level === 'RED' ? 'kľúčový predpoklad sa zmenil' : level === 'YELLOW' ? 'zbystri' : 'drží',
    temperature: t,
    bar: temperatureBar(t),
    reasonsSk: reasons,
    broken: level === 'RED',
  };
}

// ── Thesis notes (localStorage) ─────────────────────────────────────────────────────────────────────────
export interface ThesisNote {
  whyHold: string;
  changeMind: string;
  updatedAt: string;
}
export const THESIS_KEY = 'phase10_thesis_v1';
export const THESIS_EVENT = 'phase10-thesis-changed';

export function readTheses(): Record<string, ThesisNote> {
  try {
    const j = JSON.parse(localStorage.getItem(THESIS_KEY) ?? '{}');
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}
export function writeThesis(symbol: string, patch: Partial<Pick<ThesisNote, 'whyHold' | 'changeMind'>>): void {
  const all = readTheses();
  const cur = all[symbol] ?? { whyHold: '', changeMind: '', updatedAt: '' };
  all[symbol] = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  try {
    localStorage.setItem(THESIS_KEY, JSON.stringify(all));
    window.dispatchEvent(new Event(THESIS_EVENT));
  } catch {
    /* ignore */
  }
}
