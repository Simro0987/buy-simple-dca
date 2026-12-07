// Phase 1 — simple DeFi leverage module (advisory only: copyable commands, no execution).
// 67 % cold storage / max 33 % DeFi.

export type LeverageAssetKey = 'WBTC' | 'wstETH' | 'JitoSOL';

export interface LeverageAssetSpec {
  key: LeverageAssetKey;
  venueSk: string;
  maxLeverage: number;
  targetLtvPct: number;
  /** Auto-Repay trigger LTV → repay back to `repayToLtvPct`; JitoSOL has a manual alert instead */
  repayTriggerLtvPct: number;
  repayToLtvPct: number | null;
  manualAlert: boolean;
  /** liquidation threshold LTV (protocol parameter) used for the liquidation price */
  liqThresholdPct: number;
}

export const LEVERAGE_SPECS: Record<LeverageAssetKey, LeverageAssetSpec> = {
  WBTC: { key: 'WBTC', venueSk: 'Aave V3 · DeFi Saver · Arbitrum', maxLeverage: 1.4, targetLtvPct: 28.6, repayTriggerLtvPct: 55, repayToLtvPct: 40, manualAlert: false, liqThresholdPct: 78 },
  wstETH: { key: 'wstETH', venueSk: 'Aave V3 · DeFi Saver · Arbitrum', maxLeverage: 1.3, targetLtvPct: 23.1, repayTriggerLtvPct: 45, repayToLtvPct: 30, manualAlert: false, liqThresholdPct: 79 },
  JitoSOL: { key: 'JitoSOL', venueSk: 'Kamino · Solana', maxLeverage: 1.2, targetLtvPct: 16.7, repayTriggerLtvPct: 30, repayToLtvPct: null, manualAlert: true, liqThresholdPct: 65 },
};

export const MAX_DEFI_SHARE_PCT = 33;
export const BORROW_APY_BRAKE_PCT = 10;
export const S_BTC_BRAKE = 65;
export const LIQ_PROXIMITY_ALERT_PCT = 15;
export const UNWIND_LADDER_PCT = [33, 33, 100] as const;

export interface LeveragePositionInput {
  collateralQty: number;
  debtUsd: number;
  priceUsd: number | null;
  /** current USDC borrow APY in % (live) */
  borrowApyPct: number | null;
  sBtc: number;
  /** quantity of the asset the user is about to add this week (optional) */
  depositQty?: number;
  /** quantity of the token held in the portfolio (for the first 33 % collateral deposit) */
  heldQty?: number;
}

export type LeverageAction = 'BOOST' | 'HOLD' | 'ADD_COLLATERAL_OR_REPAY' | 'UNWIND' | 'FIRST_DEPOSIT' | 'NO_POSITION' | 'NO_DATA';

/** One concrete action with its own copy button (amount only — advisory, nothing executes). */
export interface LeverageOption {
  labelSk: string;
  copyValue: string;
  copyLabelSk: string;
}

export interface LeverageBox {
  spec: LeverageAssetSpec;
  action: LeverageAction;
  commandSk: string;
  ltvPct: number | null;
  liqPriceUsd: number | null;
  distanceToLiqPct: number | null;
  nearLiquidation: boolean;
  newBorrowAllowed: boolean;
  brakeReasonSk: string | null;
  unwindStepsUsd: number[];
  /** short status line, e.g. "LTV nad cieľom — bez Boostu" */
  headlineSk: string;
  options: LeverageOption[];
  /** LTV above the Auto-Repay / manual alert trigger (red) */
  overTrigger: boolean;
}

export const FIRST_DEPOSIT_SHARE = 0.33;

/**
 * Leverage-loop borrow to reach target LTV t when the borrowed USDC is swapped into more collateral:
 *   (D + B) / (V + B) = t   →   B = (t·V − D) / (1 − t)
 * V = collateral value (incl. this week's deposit), D = current debt. (Swap fees/slippage ignored.)
 */
export function loopBorrowToTargetUsd(collateralUsd: number, debtUsd: number, targetLtvPct: number): number {
  const t = targetLtvPct / 100;
  if (t <= 0 || t >= 1) return 0;
  return Math.max(0, (t * collateralUsd - debtUsd) / (1 - t));
}

/** LTV above target → exact collateral top-up X (units) or repay Z (USDC) to land exactly on target.
 *   D / ((C + X)·P) = t → X = D / (t·P) − C        (D − Z) / (C·P) = t → Z = D − t·C·P */
export function toTargetFix(collateralQty: number, debtUsd: number, priceUsd: number, targetLtvPct: number): { addQty: number; addUsd: number; repayUsd: number } {
  const t = targetLtvPct / 100;
  const addQty = Math.max(0, debtUsd / (t * priceUsd) - collateralQty);
  return { addQty, addUsd: addQty * priceUsd, repayUsd: Math.max(0, debtUsd - t * collateralQty * priceUsd) };
}

const usd2 = (n: number) => (Math.ceil(n * 100) / 100).toFixed(2);

const r2 = (n: number) => Math.round(n * 100) / 100;

export function ltvPct(collateralQty: number, debtUsd: number, priceUsd: number | null): number | null {
  if (!priceUsd || priceUsd <= 0 || collateralQty <= 0) return debtUsd > 0 ? Infinity : null;
  return r2((debtUsd / (collateralQty * priceUsd)) * 100);
}

export function liquidationPriceUsd(collateralQty: number, debtUsd: number, liqThresholdPct: number): number | null {
  if (collateralQty <= 0 || debtUsd <= 0) return null;
  return r2(debtUsd / (collateralQty * (liqThresholdPct / 100)));
}

/** 3-step unwind ladder: 33 % of debt → 33 % of the original debt → repay the rest (100 %). */
export function unwindLadder(debtUsd: number): number[] {
  if (debtUsd <= 0) return [];
  const s1 = r2(debtUsd * 0.33);
  const s2 = r2(debtUsd * 0.33);
  const s3 = r2(Math.max(0, debtUsd - s1 - s2));
  return [s1, s2, s3];
}

export function evaluateLeverageBox(key: LeverageAssetKey, i: LeveragePositionInput): LeverageBox {
  const spec = LEVERAGE_SPECS[key];
  const price = i.priceUsd && i.priceUsd > 0 ? i.priceUsd : null;
  const ltv = ltvPct(i.collateralQty, i.debtUsd, price);
  const liq = liquidationPriceUsd(i.collateralQty, i.debtUsd, spec.liqThresholdPct);
  const distanceToLiqPct = liq !== null && price ? r2(((price - liq) / price) * 100) : null;
  const nearLiquidation = distanceToLiqPct !== null && distanceToLiqPct <= LIQ_PROXIMITY_ALERT_PCT;
  const apyBrake = i.borrowApyPct !== null && i.borrowApyPct > BORROW_APY_BRAKE_PCT;
  const cycleBrake = i.sBtc > S_BTC_BRAKE;
  const brakeReasonSk = apyBrake
    ? `Borrow úrok ${i.borrowApyPct!.toFixed(2)} % > 10 %`
    : cycleBrake
      ? `S_BTC ${i.sBtc.toFixed(1)} > 65`
      : null;
  const newBorrowAllowed = brakeReasonSk === null;
  const label = key === 'JitoSOL' ? 'Kamino (JitoSOL)' : `DeFi Saver (${key})`;
  const unit = key === 'JitoSOL' ? 'SOL' : key;
  const overTrigger = ltv !== null && ltv > spec.repayTriggerLtvPct;
  const base = { spec, ltvPct: ltv, liqPriceUsd: liq, distanceToLiqPct, nearLiquidation, newBorrowAllowed, brakeReasonSk, overTrigger };
  const box = (action: LeverageAction, headlineSk: string, commandSk: string, options: LeverageOption[] = [], unwindStepsUsd: number[] = []): LeverageBox => ({
    ...base,
    action,
    headlineSk,
    commandSk,
    options,
    unwindStepsUsd,
  });

  if (!price) return box('NO_DATA', 'Čakám na živú cenu', `${label}: čakám na živú cenu.`);

  // 1) LTV above target → never "drž"; no Boost; exactly two ways back to target
  if (ltv !== null && ltv > spec.targetLtvPct) {
    const fix = toTargetFix(i.collateralQty, i.debtUsd, price, spec.targetLtvPct);
    const qty = fmtQty(Math.ceil(fix.addQty * 1e4) / 1e4);
    const ltvTxt = Number.isFinite(ltv) ? `${ltv.toFixed(1)} %` : 'dlh bez kolaterálu';
    const headline = overTrigger
      ? `LTV ${ltvTxt} nad ${spec.manualAlert ? 'alertom' : 'Auto-Repay'} ${spec.repayTriggerLtvPct} % — bez Boostu`
      : 'LTV nad cieľom — bez Boostu';
    const options: LeverageOption[] = [
      { labelSk: `Doplň kolaterál: ${qty} ${unit} ($${usd2(fix.addUsd)})`, copyValue: qty, copyLabelSk: 'Kopírovať sumu' },
      { labelSk: `alebo splať dlh: $${usd2(fix.repayUsd)} USDC`, copyValue: usd2(fix.repayUsd), copyLabelSk: 'Kopírovať USDC' },
    ];
    return box(
      'ADD_COLLATERAL_OR_REPAY',
      headline,
      `${label}: LTV ${ltvTxt} > cieľ ${spec.targetLtvPct} % → doplň ${qty} ${unit} alebo splať $${usd2(fix.repayUsd)} USDC`,
      options,
      !newBorrowAllowed && i.debtUsd > 0 ? unwindLadder(i.debtUsd) : [],
    );
  }
  // 2) brake with open debt → unwind ladder
  if (!newBorrowAllowed && i.debtUsd > 0) {
    const steps = unwindLadder(i.debtUsd);
    return box('UNWIND', `Brzda: ${brakeReasonSk}`, `${label}: ${brakeReasonSk} → Unwind krok 1: splať $${steps[0].toFixed(2)} USDC (33 % → 33 % → 100 %)`, [
      { labelSk: `Unwind krok 1: splať $${steps[0].toFixed(2)} USDC`, copyValue: steps[0].toFixed(2), copyLabelSk: 'Kopírovať USDC' },
    ], steps);
  }
  // 3) empty position
  const dep = Math.max(0, i.depositQty ?? 0);
  if (i.collateralQty <= 0 && i.debtUsd <= 0) {
    const held = Math.max(0, i.heldQty ?? 0);
    if (held > 0) {
      const q = Math.floor(held * FIRST_DEPOSIT_SHARE * 1e4) / 1e4;
      const qs = fmtQty(q);
      return box('FIRST_DEPOSIT', 'Prázdna pozícia — prvý vklad 33 %', `${label}: prvý vklad kolaterálu ${qs} ${unit} ($${usd2(q * price)}) = 33 % z držby`, [
        { labelSk: `Vlož kolaterál: ${qs} ${unit} ($${usd2(q * price)})`, copyValue: qs, copyLabelSk: 'Kopírovať sumu' },
      ]);
    }
    if (dep <= 0) return box('NO_POSITION', 'Žiadna pozícia', `${label}: žiadna pozícia — zapíš kolaterál.`);
  }
  // 4) brake without debt → no new borrowing
  if (!newBorrowAllowed) return box('HOLD', `Brzda: ${brakeReasonSk}`, `${label}: ${brakeReasonSk} → nové požičiavanie vypnuté, drž 1.0×`);
  // 5) LTV ≤ target → loop borrow to exactly the target LTV
  const borrow = loopBorrowToTargetUsd((i.collateralQty + dep) * price, i.debtUsd, spec.targetLtvPct);
  const lev = spec.maxLeverage.toFixed(2);
  if (borrow < 1) return box('HOLD', `Páka v cieli (LTV ${(ltv ?? 0).toFixed(1)} % / ${spec.targetLtvPct} %) — drž`, `${label}: páka v cieli — drž`);
  const depTxt = dep > 0 ? `Vlož ${fmtQty(dep)} ${unit} + ` : '';
  return box('BOOST', `Boost na ${lev}×: požičaj $${usd2(borrow)} USDC`, `${label}: ${depTxt}Boost na ${lev}× — požičaj $${usd2(borrow)} USDC a vymeň za ${unit} (cieľ LTV ${spec.targetLtvPct} %)`, [
    { labelSk: `${depTxt}Boost na ${lev}×: požičaj $${usd2(borrow)} USDC`, copyValue: usd2(borrow), copyLabelSk: 'Kopírovať USDC' },
  ]);
}

function fmtQty(q: number): string {
  const v = Math.max(0, q);
  return v >= 1 ? v.toFixed(2) : v.toFixed(4);
}

/** DeFi share of the combined position must stay ≤ 33 % (67 % cold storage). */
export function defiShareOk(coldUsd: number, defiUsd: number): { sharePct: number; ok: boolean } {
  const total = coldUsd + defiUsd;
  const sharePct = total > 0 ? r2((defiUsd / total) * 100) : 0;
  return { sharePct, ok: sharePct <= MAX_DEFI_SHARE_PCT };
}
