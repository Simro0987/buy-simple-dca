// Phase 9 — dynamic Trezor (ONLY sUSDS + gold: PAXG / XAUT0 on Arbitrum, GLDx on Solana), Dry Powder and TP lock.
// All curves are smooth (smoothstep / linear clamps), no manual sliders, no hardcoded market values.

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export function smoothstep(x: number, a: number, b: number): number {
  if (a === b) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface MacroSeries {
  value: number;
  value1mAgo: number;
  change1m: number;
  change1mPct: number;
  sma50: number;
  asOf: string;
}
export interface MacroFeedFile {
  source: string;
  generatedAt: string;
  us10y: MacroSeries;
  dxy: MacroSeries;
  vix: MacroSeries;
  spx: MacroSeries;
}

// sUSDS share bounds: high rates / strong dollar → up to 75–80 %; falling rates / weak dollar / high VIX → gold up to 50–60 %.
export const SUSDS_NEUTRAL = 0.65;
export const SUSDS_MAX = 0.8;
export const SUSDS_MIN = 0.45; // gold max 55 %

export interface TrezorRatio {
  susdsPct: number;
  goldPct: number;
  /** -1 (gold-friendly) … +1 (sUSDS-friendly) */
  score: number;
  ratesScore: number;
  dxyScore: number;
  vixScore: number;
  source: 'macro-feed' | 'fallback-80-20';
  reasonSk: string;
}

/**
 * score = 0.4·rates + 0.35·dxy + 0.25·vix, each in [-1, 1]:
 *  rates: level (3.5 % → 5.0 %) and 1M change (±0.30 pp)
 *  dxy:   1M change (±3 %) and level vs SMA50 (±2 %)
 *  vix:   level 18 → 32 (high VIX → gold)
 * sUSDS share = 0.65 + 0.15·score ∈ [0.45, 0.80] (rounded to 0.5 pp).
 */
export function trezorRatio(feed: MacroFeedFile | null | undefined): TrezorRatio {
  if (!feed || !(feed.us10y?.value > 0) || !(feed.dxy?.value > 0) || !(feed.vix?.value > 0)) {
    return { susdsPct: 80, goldPct: 20, score: 0, ratesScore: 0, dxyScore: 0, vixScore: 0, source: 'fallback-80-20', reasonSk: 'Makro feed (US10Y / DXY) nedostupný — ponechaný pomer 80/20.' };
  }
  const lvl = (smoothstep(feed.us10y.value, 3.5, 5.0) - 0.5) * 2;
  const trend = Math.max(-1, Math.min(1, feed.us10y.change1m / 0.3));
  const ratesScore = 0.6 * lvl + 0.4 * trend;
  const dxyCh = Math.max(-1, Math.min(1, feed.dxy.change1mPct / 3));
  const dxyLvl = feed.dxy.sma50 > 0 ? Math.max(-1, Math.min(1, ((feed.dxy.value / feed.dxy.sma50 - 1) * 100) / 2)) : 0;
  const dxyScore = 0.6 * dxyCh + 0.4 * dxyLvl;
  const vixScore = -((smoothstep(feed.vix.value, 18, 32) - 0.5) * 2); // high VIX → negative (gold)
  const score = Math.max(-1, Math.min(1, 0.4 * ratesScore + 0.35 * dxyScore + 0.25 * vixScore));
  const share = Math.max(SUSDS_MIN, Math.min(SUSDS_MAX, SUSDS_NEUTRAL + (SUSDS_MAX - SUSDS_NEUTRAL) * score));
  const susdsPct = Math.round(share * 200) / 2;
  const goldPct = Math.round((100 - susdsPct) * 2) / 2;
  const dir = score > 0.15 ? 'vyššie sadzby / silnejší dolár → viac sUSDS' : score < -0.15 ? 'klesajúce sadzby / slabší dolár / vyšší VIX → viac zlata' : 'neutrálne makro';
  return {
    susdsPct,
    goldPct,
    score: Math.round(score * 1000) / 1000,
    ratesScore: Math.round(ratesScore * 1000) / 1000,
    dxyScore: Math.round(dxyScore * 1000) / 1000,
    vixScore: Math.round(vixScore * 1000) / 1000,
    source: 'macro-feed',
    reasonSk: `US10Y ${feed.us10y.value.toFixed(2)} % (1M ${feed.us10y.change1m >= 0 ? '+' : ''}${feed.us10y.change1m.toFixed(2)} pp) · DXY ${feed.dxy.value.toFixed(2)} (1M ${feed.dxy.change1mPct >= 0 ? '+' : ''}${feed.dxy.change1mPct.toFixed(1)} %) · VIX ${feed.vix.value.toFixed(1)} → ${dir}.`,
  };
}

export interface TrezorInflowPlan {
  toSusdsUsd: number;
  toGoldUsd: number;
  deviationPct: number;
  rebalanceOld: boolean;
  noteSk: string;
}

export const REBALANCE_BAND_PCT = 10;

/**
 * Routes the NEW Trezor inflow toward the target ratio. Old positions are not rebalanced while the current
 * gold/sUSDS deviation from target is < 10 pp; at ≥ 10 pp the plan says rebalancing old positions is allowed
 * (advisory only). Cent-exact: toSusds + toGold = inflow.
 */
export function planTrezorInflow(inflowUsd: number, current: { susdsUsd: number; goldUsd: number }, ratio: TrezorRatio): TrezorInflowPlan {
  const inflow = Math.max(0, inflowUsd);
  const tot = Math.max(0, current.susdsUsd) + Math.max(0, current.goldUsd);
  const target = ratio.susdsPct / 100;
  const curShare = tot > 0 ? Math.max(0, current.susdsUsd) / tot : target;
  const deviationPct = r2(Math.abs(curShare - target) * 100);
  // inflow needed to bring the total to target
  const want = target * (tot + inflow) - Math.max(0, current.susdsUsd);
  const toSusds = Math.max(0, Math.min(inflow, tot > 0 ? want : inflow * target));
  const toSusdsUsd = Math.round(toSusds * 100) / 100;
  const rebalanceOld = tot > 0 && deviationPct >= REBALANCE_BAND_PCT;
  return {
    toSusdsUsd,
    toGoldUsd: Math.round((inflow - toSusdsUsd) * 100) / 100,
    deviationPct,
    rebalanceOld,
    noteSk: tot <= 0 ? 'Nový prítok podľa makro pomeru.' : rebalanceOld ? `Odchýlka ${deviationPct.toFixed(1)} pp ≥ 10 pp — rebalans starých pozícií povolený (len odporúčanie).` : `Odchýlka ${deviationPct.toFixed(1)} pp < 10 pp — staré pozície sa nerebalancujú, smerujú sa len nové prítoky.`,
  };
}

// ── Dry Powder ────────────────────────────────────────────────────────────────────────────────────────────
export const DRY_POWDER_S = 20;
export const MIN_TX_USD = 20;

/** Weekly draw fraction of free Trezor: 5 % at S_BTC ≥ 20 → 10 % at S_BTC = 0 (0 when S_BTC ≥ 20). */
export function dryPowderFraction(sBtc: number): number {
  if (!(sBtc < DRY_POWDER_S)) return 0;
  return 0.05 + 0.05 * clamp01((DRY_POWDER_S - sBtc) / DRY_POWDER_S);
}

export interface DryPowderPlan {
  active: boolean;
  fractionPct: number;
  freeTrezorUsd: number;
  drawUsd: number;
  fromSusdsUsd: number;
  fromGoldUsd: number;
  noteSk: string;
}

/**
 * S_BTC < 20 and Trezor > emergency reserve → weekly draw = fraction × free Trezor, sUSDS first, then gold.
 * Draws under $20 (min transaction) are not executed (drawUsd 0).
 */
export function planDryPowder(i: { sBtc: number; susdsUsd: number; goldUsd: number; emergencyReserveUsd: number }): DryPowderPlan {
  const susds = Math.max(0, i.susdsUsd || 0);
  const gold = Math.max(0, i.goldUsd || 0);
  const total = susds + gold;
  const reserve = Math.max(0, i.emergencyReserveUsd || 0);
  const free = Math.max(0, total - reserve);
  const f = dryPowderFraction(i.sBtc);
  const none = (noteSk: string): DryPowderPlan => ({ active: false, fractionPct: r2(f * 100), freeTrezorUsd: r2(free), drawUsd: 0, fromSusdsUsd: 0, fromGoldUsd: 0, noteSk });
  if (!(i.sBtc < DRY_POWDER_S)) return none('S_BTC ≥ 20 — Dry Powder neaktívne.');
  if (free <= 0) return none('Trezor neprevyšuje núdzovú rezervu.');
  const draw = Math.floor(free * f * 100) / 100;
  if (draw < MIN_TX_USD) return none(`Dry Powder $${draw.toFixed(2)} pod minimom $20 na transakciu.`);
  // sUSDS first; the part above the reserve
  const susdsFree = Math.max(0, susds - reserve);
  const fromSusds = Math.min(draw, susdsFree);
  let fromGold = Math.round((draw - fromSusds) * 100) / 100;
  let s = Math.round(fromSusds * 100) / 100;
  // gold piece under $20 → keep everything in sUSDS if possible, otherwise skip gold micro piece
  if (fromGold > 0 && fromGold < MIN_TX_USD) {
    if (susdsFree >= draw) s = draw;
    fromGold = 0;
    if (s < draw) return none('Zvyšok v zlate pod minimom $20.');
  }
  return { active: true, fractionPct: r2(f * 100), freeTrezorUsd: r2(free), drawUsd: r2(s + fromGold), fromSusdsUsd: s, fromGoldUsd: fromGold, noteSk: `S_BTC ${i.sBtc.toFixed(1)} < 20 → ${(f * 100).toFixed(1)} % z voľného Trezoru $${free.toFixed(2)} týždenne (najprv sUSDS).` };
}

// ── Take-Profit lock (WACB) ──────────────────────────────────────────────────────────────────────────────
export const TP_MIN_S = 65;
export const TP_MIN_PNL_PCT = 15;

export interface TpLockInput {
  sBtc: number;
  /** average cost basis (WACB) per unit, null = unknown */
  wacbUsd: number | null;
  priceUsd: number | null;
  withdrawUsd: number;
}

export interface TpLockResult {
  allowed: boolean;
  pnlPct: number | null;
  blocksSk: string[];
}

export function pnlVsWacbPct(priceUsd: number | null, wacbUsd: number | null): number | null {
  if (!priceUsd || !wacbUsd || !(priceUsd > 0) || !(wacbUsd > 0)) return null;
  return ((priceUsd - wacbUsd) / wacbUsd) * 100;
}

/** TP BLOCKED if S_BTC ≤ 65 OR PnL vs WACB < +15 % (or unknown) OR withdrawal < $20. */
export function evaluateTpLock(i: TpLockInput): TpLockResult {
  const pnl = pnlVsWacbPct(i.priceUsd, i.wacbUsd);
  const blocks: string[] = [];
  if (!(i.sBtc > TP_MIN_S)) blocks.push(`S_BTC ${i.sBtc.toFixed(1)} ≤ 65`);
  if (pnl === null) blocks.push('WACB neznámy');
  else if (pnl < TP_MIN_PNL_PCT) blocks.push(`PnL vs WACB ${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)} % < +15 %`);
  if (!(i.withdrawUsd >= MIN_TX_USD)) blocks.push(`suma výberu $${Math.max(0, i.withdrawUsd).toFixed(2)} < $20`);
  return { allowed: blocks.length === 0, pnlPct: pnl === null ? null : r2(pnl), blocksSk: blocks };
}

export interface TpPosition {
  symbol: string;
  isBtc: boolean;
  isAlt: boolean;
  quantity: number;
  priceUsd: number | null;
  wacbUsd: number | null;
  /** proposed take-profit amount (USD) — from the profit drip when active */
  proposedUsd: number;
}

export interface TpOrder {
  symbol: string;
  usd: number;
  pnlPct: number;
  routeSk: string;
  legs: Array<{ symbol: string; usd: number }>;
}

export interface TpPlan {
  orders: TpOrder[];
  blocked: Array<{ symbol: string; usd: number; blocksSk: string[] }>;
}

/** Allowed TPs with routing: altcoin profits → WBTC (Arbitrum); BTC profits → Trezor (sUSDS / gold by macro ratio). */
export function planTakeProfit(sBtc: number, positions: readonly TpPosition[], ratio: TrezorRatio): TpPlan {
  const orders: TpOrder[] = [];
  const blocked: TpPlan['blocked'] = [];
  for (const p of positions) {
    if (!(p.proposedUsd > 0)) continue;
    const lock = evaluateTpLock({ sBtc, wacbUsd: p.wacbUsd, priceUsd: p.priceUsd, withdrawUsd: p.proposedUsd });
    if (!lock.allowed) {
      blocked.push({ symbol: p.symbol, usd: r2(p.proposedUsd), blocksSk: lock.blocksSk });
      continue;
    }
    if (p.isBtc) {
      const s = Math.round(p.proposedUsd * ratio.susdsPct) / 100;
      orders.push({ symbol: p.symbol, usd: r2(p.proposedUsd), pnlPct: lock.pnlPct!, routeSk: `BTC zisk → Trezor: sUSDS $${s.toFixed(2)} (${ratio.susdsPct} %) + zlato $${(p.proposedUsd - s).toFixed(2)} (${ratio.goldPct} %)`, legs: [{ symbol: 'sUSDS', usd: s }, { symbol: 'zlato', usd: r2(p.proposedUsd - s) }] });
    } else {
      orders.push({ symbol: p.symbol, usd: r2(p.proposedUsd), pnlPct: lock.pnlPct!, routeSk: `Altcoin zisk → WBTC (Arbitrum)`, legs: [{ symbol: 'WBTC', usd: r2(p.proposedUsd) }] });
    }
  }
  return { orders, blocked };
}
