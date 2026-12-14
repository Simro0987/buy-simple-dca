// Phase 8.5 — per-box view: unified on-chain Aave metrics for WBTC, calm states, weekly DCA plans, automation.
import type { LeverageAssetKey, LeverageBox } from '@/lib/phase1/leverage';
import { planBorrowDca, planCollateralDca, recommendAutomation, DEFI_CAP_PCT, SAFE_LTV_PCT, type AutomationRec } from './leverageDca';

export interface AaveLiveForBox {
  liquidationThresholdPct: number;
  healthFactor: number | null;
  ltvPct: number | null;
  liqPriceUsd: number | null;
  multi: boolean;
  accountDropPct: number | null;
}

export interface BoxDcaInput {
  key: LeverageAssetKey;
  box: LeverageBox;
  sBtc: number;
  borrowApyPct: number | null;
  weeklyBuyQty: number;
  heldOutsideQty: number;
  collateralQty: number;
  debtUsd: number;
  priceUsd: number | null;
  unitSk: string;
  aave: AaveLiveForBox | null;
  kaminoLiqLtvPct?: number | null;
}

export interface BoxDcaView {
  ltPct: number;
  hf: number | null;
  ltvPct: number | null;
  liqPriceUsd: number | null;
  liqNoteSk: string | null;
  collateralUsd: number;
  safe: boolean;
  calmOnly: boolean;
  headlineOverrideSk: string | null;
  hideOptions: boolean;
  collateral: ReturnType<typeof planCollateralDca>;
  borrow: ReturnType<typeof planBorrowDca>;
  automation: AutomationRec;
}

export function buildBoxDcaView(i: BoxDcaInput): BoxDcaView {
  const b = i.box;
  const px = i.priceUsd && i.priceUsd > 0 ? i.priceUsd : null;
  let lt = b.spec.liqThresholdPct;
  let hf = b.telemetry?.healthFactor ?? null;
  let ltv = b.ltvPct;
  let liq = b.telemetry?.liqPriceUsd ?? null;
  let note: string | null = null;
  if (i.aave) {
    lt = i.aave.liquidationThresholdPct;
    hf = i.aave.healthFactor;
    ltv = i.aave.ltvPct ?? ltv;
    liq = i.aave.multi ? null : i.aave.liqPriceUsd;
    if (i.aave.multi) note = 'N/A (multi-kolaterál)';
    else if (i.aave.accountDropPct !== null) note = `${i.aave.accountDropPct.toFixed(1)} %`;
  } else if (i.key === 'JitoSOL' && i.kaminoLiqLtvPct && i.debtUsd > 0 && ltv !== null) {
    lt = i.kaminoLiqLtvPct;
    hf = i.kaminoLiqLtvPct / ltv;
    liq = px ? (px * ltv) / i.kaminoLiqLtvPct : null;
  }
  if (i.debtUsd <= 0) hf = null;
  const collateralUsd = px ? i.collateralQty * px : 0;
  const hfSafe = i.debtUsd <= 0 || (hf !== null && hf >= 1.5);
  const safe = ltv !== null && Number.isFinite(ltv) ? ltv < SAFE_LTV_PCT && hfSafe : i.debtUsd <= 0;
  const total = i.collateralQty + Math.max(0, i.heldOutsideQty);
  const defiPct = total > 0 ? (i.collateralQty / total) * 100 : 0;
  const calmOnly = defiPct >= DEFI_CAP_PCT && safe;
  const collateral = calmOnly
    ? null
    : planCollateralDca({ key: i.key, sBtc: i.sBtc, weeklyBuyQty: i.weeklyBuyQty, heldQty: i.heldOutsideQty, collateralQty: i.collateralQty, priceUsd: px });
  const borrow = planBorrowDca({
    sBtc: i.sBtc,
    borrowApyPct: i.borrowApyPct,
    collateralQty: i.collateralQty,
    newCollateralQty: collateral?.qty ?? 0,
    debtUsd: i.debtUsd,
    priceUsd: px,
    targetLtvPct: b.spec.targetLtvPct,
    healthFactor: hf,
  });
  return {
    ltPct: lt,
    hf,
    ltvPct: ltv,
    liqPriceUsd: liq,
    liqNoteSk: note,
    collateralUsd,
    safe,
    calmOnly,
    headlineOverrideSk: calmOnly ? 'BEZPEČNÉ — DRŽ' : null,
    hideOptions: safe || calmOnly,
    collateral,
    borrow,
    automation: recommendAutomation({ key: i.key, sBtc: i.sBtc, borrowApyPct: i.borrowApyPct, collateralUsd }),
  };
}
