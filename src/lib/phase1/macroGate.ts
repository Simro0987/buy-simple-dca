// Phase 1 — KROK 0 macro gate (200W SMA, +2 % re-entry hysteresis) and MSTRx mNAV zones.

export const GATE_REENTRY_BAND = 0.02;

export interface MacroGateResult {
  /** true = BTC above 200W SMA (gate OPEN, normal Core-Satellite DCA) */
  open: boolean;
  /** true = inputs missing, previous state kept */
  evaluated: boolean;
  reentryPriceUsd: number | null;
  reasonSk: string;
}

/**
 * Below the 200W SMA → gate CLOSED (100 % of weekly DCA into Core BTC).
 * Re-opening requires price > SMA × 1.02; once open it stays open until price < SMA.
 */
export function evaluateMacroGate(
  btcPrice: number | null | undefined,
  sma200w: number | null | undefined,
  previousOpen?: boolean | null,
): MacroGateResult {
  if (!btcPrice || !sma200w || btcPrice <= 0 || sma200w <= 0) {
    return {
      open: previousOpen ?? false,
      evaluated: false,
      reentryPriceUsd: null,
      reasonSk: 'Chýba cena BTC alebo 200W SMA — držím posledný stav brány.',
    };
  }
  const reentry = sma200w * (1 + GATE_REENTRY_BAND);
  let open: boolean;
  if (previousOpen === true) open = btcPrice >= sma200w;
  else if (previousOpen === false) open = btcPrice > reentry;
  else open = btcPrice > sma200w;
  return {
    open,
    evaluated: true,
    reentryPriceUsd: Math.round(reentry),
    reasonSk: open
      ? 'BTC nad 200W SMA — brána otvorená.'
      : `BTC pod 200W SMA — 100 % týždenného DCA ide do Core BTC (návrat nad $${Math.round(reentry).toLocaleString('en-US')}).`,
  };
}

export type MnavZone = 'DISCOUNT' | 'NORMAL' | 'PAUSE' | 'ROTATE' | 'UNKNOWN';

export interface MstrxDecision {
  zone: MnavZone;
  mnav: number | null;
  mnavIsLastKnown: boolean;
  allowedDca: boolean;
  /** max share of the DCA portfolio for MSTRx in the current regime (null = asset default cap) */
  capPct: number | null;
  rotateProfitsToBtc: boolean;
  fallingKnife: boolean;
  /** Phase 7 — under the closed 200W gate: share of the BTC part of the weekly DCA carved into MSTRx (0–0.15) */
  bearBtcCarveRatio: number;
  reasonSk: string;
}

export const FALLING_KNIFE_7D_PCT = -15;
/** Phase 7 — MSTRx exception under 200W SMA: only at mNAV ≤ 0.85×, max 15 % of the BTC part of the weekly DCA. */
export const MSTRX_BEAR_MAX_MNAV = 0.85;
export const MSTRX_BEAR_MAX_BTC_SHARE = 0.15;
/** Smooth (no step): 0 % of the BTC part at mNAV 0.85× → 15 % at ≤ 0.75×. */
export function mstrxBearBtcCarveRatio(mnav: number | null): number {
  if (mnav === null || !Number.isFinite(mnav) || mnav <= 0 || mnav > MSTRX_BEAR_MAX_MNAV) return 0;
  const t = Math.max(0, Math.min(1, (MSTRX_BEAR_MAX_MNAV - mnav) / 0.1));
  return Math.round(MSTRX_BEAR_MAX_BTC_SHARE * t * 10000) / 10000;
}

/** Bear-market cap for the MSTRx exception: 10 % at deep discount (≤ 0.8×) → 5 % at 1.0×, linear. */
export function mstrxBearCapPct(mnav: number): number {
  const t = Math.max(0, Math.min(1, (mnav - 0.8) / 0.2));
  return Math.round((10 - 5 * t) * 100) / 100;
}

export function mnavZone(mnav: number | null): MnavZone {
  if (mnav === null || !Number.isFinite(mnav) || mnav <= 0) return 'UNKNOWN';
  if (mnav < 1.0) return 'DISCOUNT';
  if (mnav <= 1.8) return 'NORMAL';
  if (mnav <= 2.5) return 'PAUSE';
  return 'ROTATE';
}

export function evaluateMstrx(params: {
  mnavLive: number | null | undefined;
  mnavLastKnown: number | null | undefined;
  change7dPct: number | null | undefined;
  gateOpen: boolean;
}): MstrxDecision {
  const live = params.mnavLive && params.mnavLive > 0 ? params.mnavLive : null;
  const last = params.mnavLastKnown && params.mnavLastKnown > 0 ? params.mnavLastKnown : null;
  const mnav = live ?? last;
  const mnavIsLastKnown = live === null && last !== null;
  const ch = params.change7dPct;
  const fallingKnife = typeof ch === 'number' && Number.isFinite(ch) && ch <= FALLING_KNIFE_7D_PCT;
  const zone = mnavZone(mnav);
  const m = mnav !== null ? `${mnav.toFixed(2)}×` : '—';
  const base = { zone, mnav, mnavIsLastKnown, fallingKnife, bearBtcCarveRatio: 0 };

  if (zone === 'UNKNOWN') {
    return { ...base, allowedDca: false, capPct: 0, rotateProfitsToBtc: false, reasonSk: 'mNAV nedostupné — MSTRx 0 %.' };
  }
  if (zone === 'DISCOUNT') {
    if (fallingKnife) {
      return { ...base, allowedDca: false, capPct: 0, rotateProfitsToBtc: false, reasonSk: `mNAV ${m} < 1.0×, ale Falling-Knife Guard (7D ≤ -15 %) — pauza.` };
    }
    if (params.gateOpen) {
      return { ...base, allowedDca: true, capPct: null, rotateProfitsToBtc: false, reasonSk: `mNAV ${m} < 1.0× — zľava, bežné DCA.` };
    }
    if (mnav! > MSTRX_BEAR_MAX_MNAV) {
      return { ...base, allowedDca: false, capPct: 0, rotateProfitsToBtc: false, reasonSk: `mNAV ${m} > 0.85× — pod 200W SMA pauza (výnimka iba pri mNAV ≤ 0.85×).` };
    }
    const ratio = mstrxBearBtcCarveRatio(mnav);
    return {
      ...base,
      allowedDca: true,
      capPct: null,
      bearBtcCarveRatio: ratio,
      rotateProfitsToBtc: false,
      reasonSk: `mNAV ${m} ≤ 0.85× — výnimka pod 200W SMA: ${(ratio * 100).toFixed(1)} % z BTC časti (max 15 %).`,
    };
  }
  if (zone === 'NORMAL') {
    return {
      ...base,
      allowedDca: params.gateOpen && !fallingKnife,
      capPct: params.gateOpen ? null : 0,
      rotateProfitsToBtc: false,
      reasonSk: params.gateOpen
        ? fallingKnife ? `mNAV ${m} · Falling-Knife Guard — pauza.` : `mNAV ${m} (1.0–1.8×) — bežné DCA.`
        : `mNAV ${m} (1.0–1.8×) — pod 200W SMA pauza (DCA iba nad 200W SMA).`,
    };
  }
  if (zone === 'PAUSE') {
    return { ...base, allowedDca: false, capPct: 0, rotateProfitsToBtc: false, reasonSk: `mNAV ${m} (1.8–2.5×) — pauza 0 %.` };
  }
  return { ...base, allowedDca: false, capPct: 0, rotateProfitsToBtc: true, reasonSk: `mNAV ${m} > 2.5× — rotácia ziskov do Core BTC.` };
}
