// Phase 8 — dual-engine DCA budget split (Krypto engine vs RWA engine), smooth / interpolated, no manual sliders.
//  base 80/20 · S_BTC < 20 → up to 90/10 (and the RWA 10 % → Core BTC when no stock has MoS ≥ 20 % and VIX ≤ 25)
//  S_BTC 20–65 → ~80/20 · S_BTC > 65 → crypto glides to 0 %, freed budget → undervalued stocks/ETF/commodities (≤ 50 %),
//  rest → 80/20 Trezor (sUSDS + gold) · expensive stocks (VIX < 14, no positive MoS) → RWA → BTC (S_BTC < 35) or Trezor.

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** smoothstep between a and b (0 below a, 1 above b) */
export function smooth(x: number, a: number, b: number): number {
  if (a === b) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export const BASE_CRYPTO = 0.8;
export const BEAR_CRYPTO_MAX = 0.9;
export const STOCKS_MAX = 0.5;
export const HOT_S_START = 65;
export const HOT_S_ZERO = 90;

export interface DualEngineInput {
  sBtc: number;
  /** latest VIX close (null = unknown) */
  vix: number | null;
  /** S&P 500 close vs 200D SMA in % (negative = below) */
  spxVs200Pct: number | null;
  /** best margin of safety among RWA candidates in % (null = no valued stock) */
  bestMosPct: number | null;
  btcOnly?: boolean;
}

export interface DualEngineSplit {
  /** fractions of the weekly budget, sum = 1 */
  crypto: number;
  rwaStocks: number;
  rwaToBtc: number;
  trezor: number;
  reasonsSk: string[];
}

export function dualEngineSplit(i: DualEngineInput): DualEngineSplit {
  if (i.btcOnly) return { crypto: 1, rwaStocks: 0, rwaToBtc: 0, trezor: 0, reasonsSk: ['Režim BTC ONLY — 100 % Krypto (Core BTC).'] };
  const s = i.sBtc;
  const mos = i.bestMosPct;
  const vix = i.vix;
  const reasons: string[] = [];
  // crypto share: 90 % deep below (S ≤ 10) → 80 % at S 20 → flat → glide to 0 % at S 90
  const bear = 1 - smooth(s, 10, 20);
  const hot = smooth(s, HOT_S_START, HOT_S_ZERO);
  const cryptoBase = BASE_CRYPTO + (BEAR_CRYPTO_MAX - BASE_CRYPTO) * bear;
  const crypto = cryptoBase * (1 - hot);
  let rwa = 1 - crypto;
  let rwaToBtc = 0;
  let trezor = 0;
  // bear: no cheap stock (MoS < 20 %) and calm VIX (≤ 25) → the RWA slice goes to Core BTC
  if (bear > 0) {
    const noCheap = mos === null ? 1 : 1 - smooth(mos, 10, 20);
    const calm = vix === null ? 0 : 1 - smooth(vix, 25, 30);
    const shift = rwa * bear * noCheap * calm;
    rwaToBtc += shift;
    rwa -= shift;
    if (shift > 0.005) reasons.push(`Pod 200W SMA bez akcie s MoS ≥ 20 % a VIX ${vix?.toFixed(1)} ≤ 25 → ${(shift * 100).toFixed(0)} % RWA do Core BTC.`);
  }
  // hot cycle: freed crypto budget → undervalued RWA up to 50 % total, the rest → Trezor
  if (hot > 0) {
    const undervalued = mos === null ? 0 : smooth(mos, 0, 20);
    const stocksCap = 0.2 + (STOCKS_MAX - 0.2) * undervalued;
    if (rwa > stocksCap) {
      trezor += rwa - stocksCap;
      rwa = stocksCap;
    }
    reasons.push(`Horúci cyklus (S_BTC ${s.toFixed(1)}) → krypto ${(crypto * 100).toFixed(0)} %, Trezor 80/20 ${(trezor * 100).toFixed(0)} %.`);
  }
  // expensive stocks: VIX < 14 and no positive MoS → RWA → BTC (S_BTC < 35) or Trezor (sUSDS)
  if (vix !== null && (mos === null || mos <= 0)) {
    const exp = 1 - smooth(vix, 14, 16);
    const moved = rwa * exp;
    if (moved > 0.005) {
      const toBtc = 1 - smooth(s, 30, 35);
      rwaToBtc += moved * toBtc;
      trezor += moved * (1 - toBtc);
      rwa -= moved;
      reasons.push(`Drahé akcie (VIX ${vix.toFixed(1)} < 14, žiadna kladná MoS) → RWA ${toBtc >= 0.5 ? 'do BTC' : 'do Trezoru (sUSDS)'}.`);
    }
  }
  if (i.spxVs200Pct !== null && i.spxVs200Pct < 0 && rwa > 0) reasons.push(`S&P 500 ${i.spxVs200Pct.toFixed(1)} % pod 200D SMA — akcie v zľave.`);
  const r = (x: number) => Math.round(x * 10000) / 10000;
  const out = { crypto: r(crypto), rwaStocks: r(Math.max(0, rwa)), rwaToBtc: r(rwaToBtc), trezor: r(trezor) };
  // exact sum = 1 (rounding drift lands on crypto)
  out.crypto = r(1 - out.rwaStocks - out.rwaToBtc - out.trezor);
  return { ...out, reasonsSk: reasons };
}
