import { LEVERAGE_SPECS } from '@/lib/phase1/leverage';
import { dynamicCapPct } from '@/lib/phase1/curves';
import { evaluateRotationLock } from '@/lib/phase1/rotationLock';
import {
  ALL_DCA_ASSETS,
  VAULT_ASSETS,
  isVaultAsset,
  resolveActiveDcaAssets,
  type AdvisorAssetDef,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type MarketCache,
  type SystemState,
} from '@/lib/advisorAssets';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import { computeCoreBtcEquity } from '@/lib/leverageEngine';

export const COLD_STORAGE_BATCH_USD = 1000;
export const CORE_BTC_COLD_TARGET_PCT = 67;
export const CORE_BTC_ARB_TARGET_PCT = 33;
export const CORE_BTC_ARB_SKIM_ALERT_PCT = 38;

export interface PortfolioHoldingRow {
  asset: AdvisorAssetDef;
  quantity: number;
  priceUsd: number;
  priceBtc: number;
  valueUsd: number;
  valueBtc: number;
  shareOfDcaPct: number;
  avgCostUsd: number | null;
  pnlUsdPct: number | null;
  avgCostBtc: number | null;
  gainVsBtcPct: number | null;
  weeksHeld: number;
  altBtcPercentile2y: number | null;
}

export interface RotationTriggerItem {
  asset: AdvisorAssetDef;
  severity: 'ACTION' | 'WARNING';
  badgeSk: string;
  reasonSk: string;
  rotatePct: number;
  rotateQty: number;
  rotateUsd: number;
  targetSymbol: 'BTC' | 'sUSDS';
  targetLabelSk: string;
}

export interface CoreBtcCustodyStatus {
  coldStorageBtc: number;
  arbWbtc: number;
  debtInBtc: number;
  netAaveBtc: number;
  netCoreBtc: number;
  grossCoreBtc: number;
  totalCoreBtc: number; // equals netCoreBtc (true Net Equity)
  coldStorageUsd: number;
  arbWbtcUsd: number;
  netAaveUsd: number;
  netCoreUsd: number;
  totalCoreUsd: number; // equals netCoreUsd (true Net Equity)
  coldSharePct: number;
  arbSharePct: number;
  excessArbWbtc: number;
  excessArbWbtcUsd: number;
  pendingColdStorageUsd: number;
  coldBatchProgressPct: number;
  coldBatchReady: boolean;
  skimAndLockAlert: boolean;
  /** Phase 6: Aave WBTC LTV > target → never suggest withdrawing collateral; route new DCA to Cold Storage instead */
  skimWithdrawPaused: boolean;
  aaveWbtcLtvPct: number | null;
}

export interface BtcBenchmarkSummary {
  totalDcaUsd: number;
  totalDcaBtc: number;
  benchmarkBtc: number;
  alphaBtc: number;
  alphaPct: number;
  hasBenchmarkData: boolean;
  dcaTxInvestedUsd: number;
}

export interface PortfolioAndRotationResult {
  dcaHoldings: PortfolioHoldingRow[];
  dcaBySymbol: Record<AdvisorSymbol, PortfolioHoldingRow>;
  dcaSharesPct: Record<AdvisorSymbol, number>;
  vaultQuantities: Record<'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx', number>;
  totalDcaUsd: number;
  coreBtcSharePct: number;
  hasAnyDcaHoldings: boolean;
  custody: CoreBtcCustodyStatus;
  benchmark: BtcBenchmarkSummary;
  rotationTriggers: RotationTriggerItem[];
}

export function derivePortfolioAndRotations(
  state: SystemState,
  transactions: AdvisorTransaction[],
  market: MarketCache | null,
  cycle: CycleEvaluationResult | null,
  now = new Date(),
  activeSymbols?: readonly AdvisorSymbol[] | null,
  capsPct?: Record<string, number | null>,
): PortfolioAndRotationResult {
  const assetsMetrics = market?.payload?.assets;
  const btcPrice = market?.btc_price_usd ?? 0;

  // 1. Compute quantities for all assets strictly separating DCA from Vault
  const qtyMap: Record<AdvisorSymbol, number> = {
    BTC: 0,
    MSTRx: Math.max(0, Number(state.initial_balances?.MSTRx ?? 0)),
    wstETH: Math.max(0, Number(state.initial_balances?.wstETH ?? 0)),
    SOL: Math.max(0, Number(state.initial_balances?.SOL ?? 0)),
    AAVE: Math.max(0, Number(state.initial_balances?.AAVE ?? 0)),
    LINK: Math.max(0, Number(state.initial_balances?.LINK ?? 0)),
    HYPE: Math.max(0, Number(state.initial_balances?.HYPE ?? 0)),
    PENDLE: Math.max(0, Number(state.initial_balances?.PENDLE ?? 0)),
    RENDER: Math.max(0, Number(state.initial_balances?.RENDER ?? 0)),
    UNI: Math.max(0, Number(state.initial_balances?.UNI ?? 0)),
    NEAR: Math.max(0, Number(state.initial_balances?.NEAR ?? 0)),
    BMNR: Math.max(0, Number(state.initial_balances?.BMNR ?? 0)),
    sUSDS: Math.max(0, Number(state.initial_balances?.sUSDS ?? 0)),
    GLDx: Math.max(0, Number(state.initial_balances?.GLDx ?? 0)),
    SPYx: Math.max(0, Number(state.initial_balances?.SPYx ?? 0)),
    'BRK.Bx': Math.max(0, Number(state.initial_balances?.['BRK.Bx'] ?? 0)),
  };

  // Cost basis in BTC & USD + earliest buy date per DCA asset
  const btcCostQty: Partial<Record<AdvisorSymbol, { costBtc: number; qty: number; firstMs: number }>> = {};
  const usdCostQty: Partial<Record<AdvisorSymbol, { costUsd: number; qty: number }>> = {};

  let benchmarkBtc = 0;
  let dcaTxInvestedUsd = 0;

  const sortedTxs = [...transactions].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  for (const tx of sortedTxs) {
    const sym = tx.asset_symbol;
    const q = Number(tx.quantity || 0);
    const totalUsd = Number(tx.total_usd || 0);
    const priceInBtc = Number(tx.price_in_btc || 0);
    const createdMs = new Date(tx.created_at).getTime();

    if (tx.tx_type === 'BUY_DCA' || tx.tx_type === 'BUY_LIMIT') {
      if (!isVaultAsset(sym)) {
        const prevUsd = usdCostQty[sym] ?? { costUsd: 0, qty: 0 };
        usdCostQty[sym] = {
          costUsd: prevUsd.costUsd + totalUsd,
          qty: prevUsd.qty + q,
        };
        if (sym !== 'BTC') {
          qtyMap[sym] = Math.max(0, (qtyMap[sym] ?? 0) + q);
          const prev = btcCostQty[sym] ?? { costBtc: 0, qty: 0, firstMs: createdMs };
          btcCostQty[sym] = {
            costBtc: prev.costBtc + q * priceInBtc,
            qty: prev.qty + q,
            firstMs: Math.min(prev.firstMs, createdMs),
          };
        }
        const bench =
          typeof tx.benchmark_btc_qty === 'number' && Number.isFinite(tx.benchmark_btc_qty)
            ? Math.max(0, tx.benchmark_btc_qty)
            : tx.btc_price_at_tx > 0
              ? totalUsd / tx.btc_price_at_tx
              : 0;
        benchmarkBtc += bench;
        if (bench > 0) dcaTxInvestedUsd += totalUsd;
      } else {
        // Core BTC redirected to sUSDS at S_BTC >= 72
        qtyMap[sym] = Math.max(0, (qtyMap[sym] ?? 0) + q);
      }
    } else if (tx.tx_type === 'STAKING_YIELD') {
      // Passive staking rewards increase real holdings & Alpha WITHOUT inflating benchmark cash deposits
      if (sym !== 'BTC') {
        qtyMap[sym] = Math.max(0, (qtyMap[sym] ?? 0) + Math.abs(q));
      }
    } else if (tx.tx_type === 'AAVE_REPAY') {
      // Only add to benchmark if repaid from NEW external cash (benchmark_btc_qty > 0)
      if (tx.benchmark_btc_qty > 0) {
        benchmarkBtc += tx.benchmark_btc_qty;
        dcaTxInvestedUsd += totalUsd;
      }
    } else if (tx.tx_type === 'AAVE_BOOST') {
      // Pure leverage adjustment — never inflates benchmark_btc_qty
    } else if (tx.tx_type === 'ROTATE_TO_BTC') {
      if (sym !== 'BTC' && !isVaultAsset(sym)) {
        const soldQty = Math.abs(q);
        qtyMap[sym] = Math.max(0, (qtyMap[sym] ?? 0) - soldQty);
        const prev = btcCostQty[sym];
        if (prev && prev.qty > 0) {
          const remainRatio = Math.max(0, (prev.qty - soldQty) / prev.qty);
          btcCostQty[sym] = {
            costBtc: prev.costBtc * remainRatio,
            qty: Math.max(0, prev.qty - soldQty),
            firstMs: prev.firstMs,
          };
        }
      } else if (sym === 'sUSDS') {
        qtyMap.sUSDS = Math.max(0, qtyMap.sUSDS + q);
      }
    } else if (tx.tx_type === 'DRIP_OUT_VAULT') {
      if (sym === 'sUSDS') {
        qtyMap.sUSDS = Math.max(0, qtyMap.sUSDS + Math.abs(q));
      }
    } else if (tx.tx_type === 'VAULT_BRIDGE') {
      if (sym === 'sUSDS') {
        qtyMap.sUSDS = Math.max(0, qtyMap.sUSDS - Math.abs(q));
      } else if (isVaultAsset(sym)) {
        qtyMap[sym] = Math.max(0, qtyMap[sym] + Math.abs(q));
      }
    } else if (tx.tx_type === 'DRIP_IN_BTC') {
      if (sym === 'sUSDS' || sym === 'GLDx') {
        qtyMap[sym] = Math.max(0, qtyMap[sym] - Math.abs(q));
      }
    }
  }

  // Core BTC Net Equity accounting (Phase 4.5 fix: subtract Aave V3 USDC debt!)
  const equity = computeCoreBtcEquity({
    coldStorageBtc: Number(state.cold_storage_btc || 0),
    defiCollateralWbtc: Number(state.defi_collateral_wbtc || 0),
    defiDebtUsdc: Number(state.defi_debt_usdc || 0),
    btcPriceUsd: btcPrice,
  });

  // Core BTC quantity in DCA weights & 100% BTC Benchmark MUST be Net Equity (`netCoreBtc`)
  qtyMap.BTC = equity.netCoreBtc;

  // Determine which DCA assets to display: active DCA assets + any inactive asset that still has >0 balance
  const resolvedActive = resolveActiveDcaAssets(activeSymbols ?? state.active_dca_symbols);
  const activeSet = new Set<AdvisorSymbol>(resolvedActive.map((a) => a.symbol));
  const displayedDcaAssets = ALL_DCA_ASSETS.filter(
    (a) => activeSet.has(a.symbol) || (qtyMap[a.symbol] ?? 0) > 0,
  );

  // Build DCA holding rows (STRICTLY DCA assets — NEVER includes 4 Vault assets)
  const rawDcaRows = displayedDcaAssets.map((asset) => {
    const quantity = Number((qtyMap[asset.symbol] ?? 0).toFixed(asset.symbol === 'BTC' ? 6 : 4));
    const m = assetsMetrics?.[asset.symbol];
    const priceUsd = asset.symbol === 'BTC' ? btcPrice : (m?.price_usd ?? 0);
    const priceBtc = asset.symbol === 'BTC' ? 1 : btcPrice > 0 && priceUsd > 0 ? priceUsd / btcPrice : 0;
    const valueUsd = asset.symbol === 'BTC' ? equity.netCoreUsd : Number((quantity * priceUsd).toFixed(2));
    const valueBtc =
      asset.symbol === 'BTC'
        ? Number(equity.netCoreBtc.toFixed(6))
        : Number((btcPrice > 0 ? valueUsd / btcPrice : 0).toFixed(6));

    const cb = btcCostQty[asset.symbol];
    const ucb = usdCostQty[asset.symbol];
    const avgCostUsd = ucb && ucb.qty > 0 ? Number((ucb.costUsd / ucb.qty).toFixed(4)) : null;
    const pnlUsdPct =
      avgCostUsd && avgCostUsd > 0 && priceUsd > 0
        ? Number((((priceUsd - avgCostUsd) / avgCostUsd) * 100).toFixed(1))
        : null;
    const avgCostBtc = cb && cb.qty > 0 ? cb.costBtc / cb.qty : null;
    const gainVsBtcPct =
      avgCostBtc && avgCostBtc > 0 && priceBtc > 0
        ? Number((((priceBtc - avgCostBtc) / avgCostBtc) * 100).toFixed(1))
        : null;
    const weeksHeld =
      cb && cb.qty > 0
        ? Number((Math.max(0, now.getTime() - cb.firstMs) / (7 * 86400 * 1000)).toFixed(1))
        : 0;

    return {
      asset,
      quantity,
      priceUsd,
      priceBtc,
      valueUsd,
      valueBtc,
      shareOfDcaPct: 0,
      avgCostUsd,
      pnlUsdPct,
      avgCostBtc,
      gainVsBtcPct,
      weeksHeld,
      altBtcPercentile2y: m?.alt_btc_percentile_2y ?? null,
    };
  });

  const totalDcaUsd = Number(rawDcaRows.reduce((s, r) => s + r.valueUsd, 0).toFixed(2));
  const dcaHoldings: PortfolioHoldingRow[] = rawDcaRows.map((r) => ({
    ...r,
    shareOfDcaPct: totalDcaUsd > 0 ? Number(((r.valueUsd / totalDcaUsd) * 100).toFixed(1)) : 0,
  }));

  const dcaBySymbol = Object.fromEntries(dcaHoldings.map((h) => [h.asset.symbol, h])) as Record<
    AdvisorSymbol,
    PortfolioHoldingRow
  >;

  const dcaSharesPct = Object.fromEntries(
    dcaHoldings.map((h) => [h.asset.symbol, h.shareOfDcaPct]),
  ) as Record<AdvisorSymbol, number>;

  const coreBtcSharePct = dcaSharesPct.BTC ?? 0;
  const hasAnyDcaHoldings = totalDcaUsd > 0 || equity.netCoreBtc > 0 || equity.grossCoreBtc > 0;

  // Core BTC Custody (67% Cold Storage / 33% Net Arbitrum Aave Equity)
  const coldStorageUsd = Number((equity.coldStorageBtc * btcPrice).toFixed(2));
  const targetArbNetBtc = equity.netCoreBtc * (CORE_BTC_ARB_TARGET_PCT / 100);
  const excessArbWbtc = Number(Math.max(0, equity.netAaveBtc - targetArbNetBtc).toFixed(6));
  const excessArbWbtcUsd = Number((excessArbWbtc * btcPrice).toFixed(2));
  const pendingColdStorageUsd = Math.max(0, Number(state.pending_cold_storage_usd || 0));
  const effectiveColdBatchUsd = Math.max(excessArbWbtcUsd, pendingColdStorageUsd);
  const coldBatchProgressPct = Number(
    Math.min(100, (effectiveColdBatchUsd / COLD_STORAGE_BATCH_USD) * 100).toFixed(1),
  );
  const coldBatchReady = effectiveColdBatchUsd >= COLD_STORAGE_BATCH_USD;
  const skimAndLockAlert = equity.netCoreBtc > 0 && equity.aaveSharePct > CORE_BTC_ARB_SKIM_ALERT_PCT;
  const aaveWbtcLtvPct =
    equity.defiCollateralWbtc > 0 && equity.debtInBtc > 0 ? Number(((equity.debtInBtc / equity.defiCollateralWbtc) * 100).toFixed(2)) : null;
  const skimWithdrawPaused = aaveWbtcLtvPct !== null && aaveWbtcLtvPct > LEVERAGE_SPECS.WBTC.targetLtvPct;

  const custody: CoreBtcCustodyStatus = {
    coldStorageBtc: equity.coldStorageBtc,
    arbWbtc: equity.defiCollateralWbtc,
    debtInBtc: equity.debtInBtc,
    netAaveBtc: equity.netAaveBtc,
    netCoreBtc: equity.netCoreBtc,
    grossCoreBtc: equity.grossCoreBtc,
    totalCoreBtc: equity.netCoreBtc,
    coldStorageUsd,
    arbWbtcUsd: equity.grossCollateralUsd,
    netAaveUsd: equity.netAaveUsd,
    netCoreUsd: equity.netCoreUsd,
    totalCoreUsd: equity.netCoreUsd,
    coldSharePct: equity.coldSharePct,
    arbSharePct: equity.aaveSharePct,
    excessArbWbtc,
    excessArbWbtcUsd,
    pendingColdStorageUsd,
    coldBatchProgressPct,
    coldBatchReady,
    skimAndLockAlert,
    skimWithdrawPaused,
    aaveWbtcLtvPct,
  };

  // 100% BTC DCA Benchmark (strictly DCA Net Equity — Vault & borrowed debt excluded)
  const totalDcaBtc = Number((btcPrice > 0 ? totalDcaUsd / btcPrice : equity.netCoreBtc).toFixed(6));
  const roundedBenchBtc = Number(benchmarkBtc.toFixed(6));
  const hasBenchmarkData = roundedBenchBtc > 0;
  const alphaBtc = hasBenchmarkData ? Number((totalDcaBtc - roundedBenchBtc).toFixed(6)) : 0;
  const alphaPct = hasBenchmarkData ? Number(((alphaBtc / roundedBenchBtc) * 100).toFixed(1)) : 0;

  const benchmark: BtcBenchmarkSummary = {
    totalDcaUsd,
    totalDcaBtc,
    benchmarkBtc: roundedBenchBtc,
    alphaBtc,
    alphaPct,
    hasBenchmarkData,
    dcaTxInvestedUsd: Number(dcaTxInvestedUsd.toFixed(2)),
  };

  // Rotation Triggers -> BTC (or sUSDS if S_BTC >= 78)
  const rotationTriggers: RotationTriggerItem[] = [];
  const targetSymbol: 'BTC' | 'sUSDS' = cycle && cycle.sBtc >= 78 ? 'sUSDS' : 'BTC';
  const targetLabelSk = targetSymbol === 'sUSDS' ? 'sUSDS (S_BTC ≥ 78)' : 'WBTC / BTC';
  const mstrMnav = market?.mstr_mnav ?? null;
  const inUptrend = Boolean(cycle?.above50dEma && cycle?.above200wSma);

  for (const row of dcaHoldings) {
    if (row.asset.symbol === 'BTC' || row.valueUsd <= 0 || row.quantity <= 0) continue;

    // 1. MSTRx mNAV profit rotation
    if (row.asset.symbol === 'MSTRx' && mstrMnav !== null) {
      if (mstrMnav > 2.5) {
        rotationTriggers.push({
          asset: row.asset,
          severity: 'ACTION',
          badgeSk: `ROTÁCIA 50 % → ${targetSymbol === 'sUSDS' ? 'sUSDS' : 'BTC'}`,
          reasonSk: `MSTR mNAV ${mstrMnav.toFixed(2)}× > 2.50× — rotácia ziskov do Core BTC`,
          rotatePct: 50,
          rotateQty: Number((row.quantity * 0.5).toFixed(4)),
          rotateUsd: Number((row.valueUsd * 0.5).toFixed(2)),
          targetSymbol,
          targetLabelSk,
        });
        continue;
      }
    }

    // 2. High-Beta Time-Stop in uptrend (12-15w warning, >=16w rotate)
    if (row.asset.category === 'HIGH_BETA' && inUptrend && row.weeksHeld >= 12) {
      if (row.weeksHeld >= 16) {
        rotationTriggers.push({
          asset: row.asset,
          severity: 'ACTION',
          badgeSk: `TIME-STOP ROTÁCIA → ${targetSymbol === 'sUSDS' ? 'sUSDS' : 'BTC'}`,
          reasonSk: `High-Beta držané ${row.weeksHeld.toFixed(0)} týž. (≥ 16 týž. v rastovom trende)`,
          rotatePct: 100,
          rotateQty: row.quantity,
          rotateUsd: row.valueUsd,
          targetSymbol,
          targetLabelSk,
        });
        continue;
      } else {
        rotationTriggers.push({
          asset: row.asset,
          severity: 'WARNING',
          badgeSk: `TIME-STOP VAROVANIE (${row.weeksHeld.toFixed(0)}/16 týž.)`,
          reasonSk: 'High-Beta sa blíži k 16-týždňovému time-stopu v rastovom trende.',
          rotatePct: 0,
          rotateQty: 0,
          rotateUsd: 0,
          targetSymbol,
          targetLabelSk,
        });
      }
    }

    // 3. Outperformance >= +50% vs BTC
    if (row.gainVsBtcPct !== null && row.gainVsBtcPct >= 50) {
      rotationTriggers.push({
        asset: row.asset,
        severity: 'ACTION',
        badgeSk: `ROTÁCIA 30 % → ${targetSymbol === 'sUSDS' ? 'sUSDS' : 'BTC'}`,
        reasonSk: `Nadvýkonnosť +${row.gainVsBtcPct.toFixed(1)} % voči BTC (≥ +50 %)`,
        rotatePct: 30,
        rotateQty: Number((row.quantity * 0.3).toFixed(4)),
        rotateUsd: Number((row.valueUsd * 0.3).toFixed(2)),
        targetSymbol,
        targetLabelSk,
      });
      continue;
    }

    // 4. Dynamic cap hit OR 2Y ALT/BTC percentile >= 90
    const dynCap = capsPct && row.asset.symbol in capsPct ? capsPct[row.asset.symbol] : dynamicCapPct(row.asset.portfolioCapPct, cycle?.sBtc ?? 50);
    const capHit = dynCap !== null && dynCap !== undefined && row.shareOfDcaPct >= dynCap;
    const pct90 = row.altBtcPercentile2y !== null && row.altBtcPercentile2y >= 90;
    if (capHit || pct90) {
      rotationTriggers.push({
        asset: row.asset,
        severity: 'ACTION',
        badgeSk: `ROTÁCIA 30 % → ${targetSymbol === 'sUSDS' ? 'sUSDS' : 'BTC'}`,
        reasonSk: capHit
          ? `Dynamický strop (${row.shareOfDcaPct.toFixed(1)} % ≥ ${(dynCap ?? 0).toFixed(1)} %)`
          : `ALT/BTC na ${row.altBtcPercentile2y?.toFixed(0)}. percentile (≥ 90. perc. za 2Y)`,
        rotatePct: 30,
        rotateQty: Number((row.quantity * 0.3).toFixed(4)),
        rotateUsd: Number((row.valueUsd * 0.3).toFixed(2)),
        targetSymbol,
        targetLabelSk,
      });
    }
  }

  // Phase 1 loss lock: an ACTION rotation/trim is shown only if ALL 3 conditions hold
  // (profit, dynamic cap exceeded by +3 pp, value ≥ $25). Over the cap in a loss → never sell, new DCA $0.
  const lockedTriggers: RotationTriggerItem[] = [];
  for (const t of rotationTriggers) {
    if (t.severity !== 'ACTION') {
      lockedTriggers.push(t);
      continue;
    }
    const row = dcaBySymbol[t.asset.symbol];
    const cap = capsPct && t.asset.symbol in capsPct ? capsPct[t.asset.symbol] : dynamicCapPct(t.asset.portfolioCapPct, cycle?.sBtc ?? 50);
    // MSTRx (> 2.5× mNAV) and percentile rotations use the cap overshoot from the cap itself
    const lock = evaluateRotationLock({
      pnlUsdPct: row?.pnlUsdPct ?? null,
      gainVsBtcPct: row?.gainVsBtcPct ?? null,
      rotateToBtc: t.targetSymbol === 'BTC',
      sharePct: row?.shareOfDcaPct ?? 0,
      dynamicCapPct: cap ?? null,
      rotateUsd: t.rotateUsd,
    });
    if (lock.allowed) lockedTriggers.push(t);
    else if (lock.passiveDcaZero) {
      lockedTriggers.push({
        ...t,
        severity: 'WARNING',
        badgeSk: 'NAD STROPOM V MÍNUSE → DCA $0',
        reasonSk: 'Nepredávať — nové DCA pre tento token je $0, kým podiel neklesne pod strop.',
        rotatePct: 0,
        rotateQty: 0,
        rotateUsd: 0,
      });
    }
  }
  rotationTriggers.length = 0;
  rotationTriggers.push(...lockedTriggers);

  const vaultQuantities = Object.fromEntries(
    VAULT_ASSETS.map((v) => [v.symbol, Number((qtyMap[v.symbol] ?? 0).toFixed(4))]),
  ) as Record<'sUSDS' | 'GLDx' | 'SPYx' | 'BRK.Bx', number>;

  return {
    dcaHoldings,
    dcaBySymbol,
    dcaSharesPct,
    vaultQuantities,
    totalDcaUsd,
    coreBtcSharePct,
    hasAnyDcaHoldings,
    custody,
    benchmark,
    rotationTriggers,
  };
}

export interface BenchmarkTimeSeriesPoint {
  dateIso: string;
  label: string;
  systemBtc: number;
  benchmarkBtc: number;
  alphaPct: number;
}

/**
 * Phase 4.7: Replays real chronological DCA transactions to build a true historical series
 * comparing `Tvoj systém (čisté BTC)` vs `Čisté 100 % BTC DCA (BTC)` + today's live point.
 * Returns [] / < 2 points when insufficient real transactions exist (NEVER synthetic curves).
 */
export function buildBenchmarkTimeSeries(
  transactions: AdvisorTransaction[],
  currentPrices: Partial<Record<AdvisorSymbol, number>>,
  systemState: SystemState,
  now = new Date(),
): BenchmarkTimeSeriesPoint[] {
  const relevantTypes = new Set<AdvisorTransaction['tx_type']>([
    'BUY_DCA',
    'BUY_LIMIT',
    'ROTATE_TO_BTC',
    'STAKING_YIELD',
    'AAVE_BOOST',
    'AAVE_REPAY',
  ]);

  const relevantTxs = [...transactions]
    .filter((tx) => relevantTypes.has(tx.tx_type) && !isVaultAsset(tx.asset_symbol))
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  if (relevantTxs.length === 0) return [];

  const runningQty: Partial<Record<AdvisorSymbol, number>> = {
    BTC: 0,
  };
  const lastKnownPriceUsd: Partial<Record<AdvisorSymbol, number>> = { ...currentPrices };
  let runningDebtUsdc = 0;
  let cumulativeBenchBtc = 0;

  const byDate = new Map<string, BenchmarkTimeSeriesPoint>();

  for (const tx of relevantTxs) {
    const sym = tx.asset_symbol;
    const qty = Number(tx.quantity || 0);
    const pxUsd = Number(tx.price_usd || 0);
    const totalUsd = Number(tx.total_usd || 0);
    const btcPx = Number(tx.btc_price_at_tx || currentPrices.BTC || 0);

    if (pxUsd > 0) lastKnownPriceUsd[sym] = pxUsd;
    if (btcPx > 0) lastKnownPriceUsd.BTC = btcPx;

    if (tx.tx_type === 'BUY_DCA' || tx.tx_type === 'BUY_LIMIT') {
      runningQty[sym] = Math.max(0, (runningQty[sym] ?? 0) + qty);
      const bench =
        typeof tx.benchmark_btc_qty === 'number' && Number.isFinite(tx.benchmark_btc_qty)
          ? Math.max(0, tx.benchmark_btc_qty)
          : btcPx > 0
            ? totalUsd / btcPx
            : 0;
      cumulativeBenchBtc += bench;
    } else if (tx.tx_type === 'STAKING_YIELD') {
      runningQty[sym] = Math.max(0, (runningQty[sym] ?? 0) + Math.abs(qty));
    } else if (tx.tx_type === 'ROTATE_TO_BTC') {
      if (sym !== 'BTC') {
        runningQty[sym] = Math.max(0, (runningQty[sym] ?? 0) - Math.abs(qty));
        if (btcPx > 0) {
          runningQty.BTC = (runningQty.BTC ?? 0) + totalUsd / btcPx;
        }
      }
    } else if (tx.tx_type === 'AAVE_BOOST') {
      // Increases WBTC collateral and USDC debt equally -> net equity unchanged
      runningQty.BTC = (runningQty.BTC ?? 0) + Math.abs(qty);
      runningDebtUsdc += Math.abs(totalUsd);
    } else if (tx.tx_type === 'AAVE_REPAY') {
      runningDebtUsdc = Math.max(0, runningDebtUsdc - Math.abs(totalUsd));
      if (tx.benchmark_btc_qty > 0) {
        cumulativeBenchBtc += tx.benchmark_btc_qty;
      } else {
        // Repaid from collateral WBTC
        runningQty.BTC = Math.max(0, (runningQty.BTC ?? 0) - Math.abs(qty));
      }
    }

    if (btcPx <= 0 || cumulativeBenchBtc <= 0) continue;

    let systemUsd = 0;
    for (const [s, q] of Object.entries(runningQty) as Array<[AdvisorSymbol, number]>) {
      if (!q || q <= 0) continue;
      const p = s === 'BTC' ? btcPx : (lastKnownPriceUsd[s] ?? 0);
      systemUsd += q * p;
    }
    const netSystemUsd = Math.max(0, systemUsd - runningDebtUsdc);
    const systemBtc = netSystemUsd / btcPx;
    const alphaPct = ((systemBtc - cumulativeBenchBtc) / cumulativeBenchBtc) * 100;

    const dayKey = tx.created_at.slice(0, 10);
    byDate.set(dayKey, {
      dateIso: tx.created_at,
      label: dayKey.slice(5),
      systemBtc: Number(systemBtc.toFixed(6)),
      benchmarkBtc: Number(cumulativeBenchBtc.toFixed(6)),
      alphaPct: Number(alphaPct.toFixed(1)),
    });
  }

  // Append today's live Net Equity point when live BTC price exists
  const liveBtcPx = currentPrices.BTC ?? 0;
  if (liveBtcPx > 0 && cumulativeBenchBtc > 0) {
    const liveEquity = computeCoreBtcEquity({
      coldStorageBtc: systemState.cold_storage_btc,
      defiCollateralWbtc: systemState.defi_collateral_wbtc,
      defiDebtUsdc: systemState.defi_debt_usdc,
      btcPriceUsd: liveBtcPx,
    });
    let liveAltsUsd = 0;
    for (const [s, q] of Object.entries(runningQty) as Array<[AdvisorSymbol, number]>) {
      if (s === 'BTC' || !q || q <= 0) continue;
      liveAltsUsd += q * (currentPrices[s] ?? lastKnownPriceUsd[s] ?? 0);
    }
    const liveSystemBtc = liveEquity.netCoreBtc + liveAltsUsd / liveBtcPx;
    // Only replace BTC equity if user has state balances; otherwise fall back to tx-replayed BTC
    const finalLiveBtc =
      liveEquity.grossCoreBtc > 0
        ? liveSystemBtc
        : Math.max(0, ((runningQty.BTC ?? 0) * liveBtcPx - runningDebtUsdc + liveAltsUsd) / liveBtcPx);
    const liveAlphaPct = ((finalLiveBtc - cumulativeBenchBtc) / cumulativeBenchBtc) * 100;
    const todayKey = now.toISOString().slice(0, 10);

    byDate.set(`${todayKey}-live`, {
      dateIso: now.toISOString(),
      label: 'Dnes',
      systemBtc: Number(finalLiveBtc.toFixed(6)),
      benchmarkBtc: Number(cumulativeBenchBtc.toFixed(6)),
      alphaPct: Number(liveAlphaPct.toFixed(1)),
    });
  }

  return Array.from(byDate.values()).sort(
    (a, b) => new Date(a.dateIso).getTime() - new Date(b.dateIso).getTime(),
  );
}

export const SKIM_PAUSED_MESSAGE_SK =
  'Výber z Aave pozastavený (LTV nad cieľom) — na vyrovnanie 67/33 smeruj nové týždenné DCA nákupy priamo do Cold Storage.';
