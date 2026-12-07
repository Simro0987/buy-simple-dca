// Phase 1 — All-Weather "Snehová guľa" rules for $0 new deposits.

export interface SnowballInput {
  sBtc: number;
  /** drawdown from ATH in % (positive number, e.g. 22 = -22 %) */
  spyDrawdownPct: number | null;
  brkDrawdownPct: number | null;
  susdsUsd: number;
  gldxUsd: number;
  stabilityUsd: number; // SPYx + BRK.Bx
  debtUsd: number;
  /** USD flowing into the vault this week (drip-out / profits) */
  vaultInflowUsd: number;
}

export type AmmoTarget = 'BTC' | 'SPYx/BRK.Bx' | 'NONE';

export interface SnowballPlan {
  ammoTarget: AmmoTarget;
  ammoReasonSk: string;
  /** GLDx ↔ Stability cross rebalance: positive = move USD from GLDx to Stability, negative = from Stability to GLDx */
  crossRebalanceUsd: number;
  unwindFirstUsd: number;
  toStabilityUsd: number;
  toAmmoUsd: number;
  stepsSk: string[];
}

export const STABILITY_DIP_PCT = 20;
export const CROSS_BAND_PP = 5;

export function planSnowball(i: SnowballInput): SnowballPlan {
  const stepsSk: string[] = [];
  let ammoTarget: AmmoTarget = 'NONE';
  let ammoReasonSk = 'Žiadna výrazná zľava — munícia čaká.';
  const dip = Math.max(i.spyDrawdownPct ?? 0, i.brkDrawdownPct ?? 0);
  if (i.sBtc < 15) {
    ammoTarget = 'BTC';
    ammoReasonSk = `S_BTC ${i.sBtc.toFixed(1)} < 15 — sUSDS munícia prioritne do BTC.`;
  } else if (dip >= STABILITY_DIP_PCT) {
    ammoTarget = 'SPYx/BRK.Bx';
    ammoReasonSk = `BTC v norme, SPYx/BRK.Bx -${dip.toFixed(1)} % od ATH — sUSDS nakúpi Stabilitu.`;
  }
  if (ammoTarget !== 'NONE') stepsSk.push(ammoReasonSk);

  // Cross rebalance GLDx ↔ Stability toward 50/50 of (GLDx + Stability), with a ±5 pp band.
  // Stability is never sold into risky altcoins — only into GLDx.
  let crossRebalanceUsd = 0;
  const pair = i.gldxUsd + i.stabilityUsd;
  if (pair > 0) {
    const gldShare = (i.gldxUsd / pair) * 100;
    if (Math.abs(gldShare - 50) > CROSS_BAND_PP) {
      crossRebalanceUsd = Math.round(((gldShare - 50) / 100) * pair * 100) / 100;
      stepsSk.push(
        crossRebalanceUsd > 0
          ? `Krížový rebalans: $${crossRebalanceUsd.toFixed(0)} GLDx → Stabilita.`
          : `Krížový rebalans: $${Math.abs(crossRebalanceUsd).toFixed(0)} Stabilita → GLDx.`,
      );
    }
  }

  let unwindFirstUsd = 0;
  let toStabilityUsd = 0;
  let toAmmoUsd = 0;
  if (i.sBtc >= 65 && i.vaultInflowUsd > 0) {
    unwindFirstUsd = Math.min(i.debtUsd, i.vaultInflowUsd);
    const rest = Math.max(0, i.vaultInflowUsd - unwindFirstUsd);
    toStabilityUsd = Math.round(rest * 0.2 * 100) / 100;
    toAmmoUsd = Math.round(rest * 0.8 * 100) / 100;
    if (unwindFirstUsd > 0) stepsSk.push(`S_BTC ≥ 65: najprv 100 % Unwind dlhu ($${unwindFirstUsd.toFixed(0)}).`);
    if (rest > 0) stepsSk.push(`Potom 80/20 Trezor: $${toAmmoUsd.toFixed(0)} sUSDS/GLDx + $${toStabilityUsd.toFixed(0)} SPYx/BRK.Bx (jednosmerný ventil).`);
  }
  return { ammoTarget, ammoReasonSk, crossRebalanceUsd, unwindFirstUsd, toStabilityUsd, toAmmoUsd, stepsSk };
}
