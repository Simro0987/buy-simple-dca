// Phase 10 — leverage audit, DeFi stress test and one-click backup export (JSON + CSV). Pure functions.

export interface LeverageAuditInput {
  key: string;
  collateralQty: number;
  debtUsd: number;
  priceUsd: number | null;
  /** WACB of the collateral asset (journal) */
  wacbUsd: number | null;
  borrowApyPct: number | null;
  /** days since the first leverage journal event (null = unknown) */
  daysOpen: number | null;
  /** number of leverage executions in the journal */
  executions: number;
}

export interface LeverageAuditResult {
  key: string;
  ok: boolean;
  leveragedPnlUsd: number | null;
  spotEquivalentPnlUsd: number | null;
  interestUsd: number | null;
  costsUsd: number | null;
  netBenefitUsd: number | null;
  noteSk: string;
}

/** Same cost model as the Phase 8.5 gas guard: $0.05 per execution. */
export const EXEC_COST_USD = 0.05;
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Assumption: the borrowed USDC was used to buy more of the same collateral at its WACB.
 * equity = collateral cost − debt; spot equivalent = equity held in the asset without debt.
 * leveraged PnL = qty·P − debt − equity − interest − costs; spot PnL = equity·(P/WACB − 1).
 */
export function auditLeverage(i: LeverageAuditInput): LeverageAuditResult {
  const na = (noteSk: string): LeverageAuditResult => ({ key: i.key, ok: false, leveragedPnlUsd: null, spotEquivalentPnlUsd: null, interestUsd: null, costsUsd: null, netBenefitUsd: null, noteSk });
  if (!(i.collateralQty > 0) || !(i.debtUsd > 0)) return na('Bez pákovej pozície.');
  if (!i.priceUsd || !i.wacbUsd || i.wacbUsd <= 0) return na('n/a — chýba cena alebo WACB.');
  if (i.borrowApyPct === null || i.daysOpen === null) return na('n/a — chýba Borrow APY alebo dátum otvorenia v denníku.');
  const cost = i.collateralQty * i.wacbUsd;
  const equity = cost - i.debtUsd;
  if (!(equity > 0)) return na('n/a — dlh ≥ obstarávacia cena kolaterálu.');
  const interest = (i.debtUsd * i.borrowApyPct) / 100 * (i.daysOpen / 365);
  const costs = i.executions * EXEC_COST_USD;
  const value = i.collateralQty * i.priceUsd;
  const lev = value - i.debtUsd - equity - interest - costs;
  const spot = equity * (i.priceUsd / i.wacbUsd - 1);
  return {
    key: i.key,
    ok: true,
    leveragedPnlUsd: r2(lev),
    spotEquivalentPnlUsd: r2(spot),
    interestUsd: r2(interest),
    costsUsd: r2(costs),
    netBenefitUsd: r2(lev - spot),
    noteSk: `Predpoklad: požičané USDC kúpené do kolaterálu za WACB · ${i.daysOpen.toFixed(0)} dní · úrok ${i.borrowApyPct.toFixed(2)} % APY.`,
  };
}

export const STRESS = { BTC: -0.4, ETH: -0.48, SOL: -0.55 } as const;

export interface StressBox {
  key: 'WBTC' | 'wstETH' | 'JitoSOL';
  collateralQty: number;
  collateralUsd: number;
  debtUsd: number;
  /** liquidation threshold % (on-chain where available) */
  ltPct: number;
  /** Auto-Repay trigger / target Ratio % (collateral / debt × 100) */
  repayTriggerPct: number;
  repayTargetPct: number;
  automationAvailable: boolean;
}

export interface StressResult {
  lineSk: string;
  boxes: Array<{ key: string; shockedRatioPct: number | null; hfAfter: number | null; repayFires: boolean; liquidated: boolean; repayUsd: number }>;
  netWorthAfterUsd: number;
}

export function stressShock(key: StressBox['key']): number {
  return key === 'WBTC' ? STRESS.BTC : key === 'wstETH' ? STRESS.ETH : STRESS.SOL;
}

/**
 * Scenario BTC −40 % / ETH −48 % / SOL −55 %. Auto-Repay fires when shocked Ratio ≤ trigger (and automation is
 * available, collateral ≥ $500); it sells collateral to repay debt back to the target Ratio (net worth unchanged
 * apart from the sale). Liquidation when HF < 1.
 * netWorthAfter = netWorthNow + Σ shocked asset losses (all holdings of BTC/ETH/SOL-like assets passed in).
 */
export function stressTest(i: { netWorthUsd: number; holdings: Array<{ asset: 'BTC' | 'ETH' | 'SOL'; usd: number }>; boxes: StressBox[] }): StressResult {
  const loss = i.holdings.reduce((s, h) => s + h.usd * STRESS[h.asset], 0);
  const boxes = i.boxes
    .filter((b) => b.collateralUsd > 0)
    .map((b) => {
      const shocked = b.collateralUsd * (1 + stressShock(b.key));
      if (!(b.debtUsd > 0)) return { key: b.key, shockedRatioPct: null, hfAfter: null, repayFires: false, liquidated: false, repayUsd: 0 };
      const ratio = (shocked / b.debtUsd) * 100;
      const hf = (shocked * b.ltPct) / 100 / b.debtUsd;
      const fires = b.automationAvailable && ratio <= b.repayTriggerPct;
      // repay to target ratio: debt_after = shocked / (target/100); collateral sold ≈ repay
      const repay = fires ? Math.max(0, b.debtUsd - shocked / (b.repayTargetPct / 100)) : 0;
      return { key: b.key, shockedRatioPct: r2(ratio), hfAfter: Math.round(hf * 100) / 100, repayFires: fires, liquidated: hf < 1, repayUsd: r2(repay) };
    });
  const netWorthAfterUsd = r2(i.netWorthUsd + loss);
  const parts = boxes.map((b) => `${b.key}: ${b.hfAfter === null ? 'bez dlhu' : `HF ${b.hfAfter.toFixed(2)}`}${b.repayFires ? ` · Auto-Repay ÁNO (−$${b.repayUsd.toFixed(0)} dlhu)` : ''}${b.liquidated ? ' · LIKVIDÁCIA' : ''}`);
  return { lineSk: `Stres BTC −40 % / ETH −48 % / SOL −55 % → ${parts.length ? parts.join(' · ') : 'žiadna DeFi pozícia'} · čistý majetok ≈ $${netWorthAfterUsd.toFixed(0)}`, boxes, netWorthAfterUsd };
}

// ── Export backup ────────────────────────────────────────────────────────────────────────────────────────
const SECRET_KEY = /(phase9_exec_keys|secret|apikey|api_key|private|seed|mnemonic|password|pin|session|auth|token)/i;
const EXPORT_PREFIXES = ['btc_cycle_advisor_v1:', 'phase1_', 'phase2_', 'phase8_', 'phase85_', 'phase9_exec_settings', 'phase10_'];

export function isExportableKey(k: string): boolean {
  return EXPORT_PREFIXES.some((p) => k.startsWith(p)) && !SECRET_KEY.test(k);
}

export interface ExportBundle {
  app: 'buy-simple-dca';
  phase: 10;
  exported_at: string;
  transactions: unknown[];
  wacb: Array<{ symbol: string; quantity: number; avgCostUsd: number | null }>;
  theses: Record<string, unknown>;
  settings: Record<string, unknown>;
}

export function buildExportBundle(storage: Pick<Storage, 'length' | 'key' | 'getItem'>, data: { transactions: unknown[]; wacb: ExportBundle['wacb'] }, now = new Date()): ExportBundle {
  const settings: Record<string, unknown> = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (!k || !isExportableKey(k)) continue;
    const raw = storage.getItem(k);
    if (raw === null) continue;
    try {
      settings[k] = JSON.parse(raw);
    } catch {
      settings[k] = raw;
    }
  }
  let theses: Record<string, unknown> = {};
  try {
    theses = JSON.parse(storage.getItem('phase10_thesis_v1') ?? '{}') ?? {};
  } catch {
    theses = {};
  }
  return { app: 'buy-simple-dca', phase: 10, exported_at: now.toISOString(), transactions: data.transactions, wacb: data.wacb, theses, settings };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV with sections: transactions, wacb, theses, settings. Never contains encrypted keys or PIN. */
export function exportBundleToCsv(b: ExportBundle): string {
  const lines: string[] = [];
  lines.push('# transactions');
  const txs = b.transactions as Array<Record<string, unknown>>;
  const cols = ['id', 'created_at', 'tx_type', 'asset_symbol', 'quantity', 'price_usd', 'total_usd', 'note'];
  lines.push(cols.join(','));
  for (const t of txs) lines.push(cols.map((c) => csvCell(t[c])).join(','));
  lines.push('', '# wacb', 'symbol,quantity,avgCostUsd');
  for (const w of b.wacb) lines.push([w.symbol, w.quantity, w.avgCostUsd].map(csvCell).join(','));
  lines.push('', '# theses', 'symbol,whyHold,changeMind,updatedAt');
  for (const [s, v] of Object.entries(b.theses)) {
    const n = v as { whyHold?: string; changeMind?: string; updatedAt?: string };
    lines.push([s, n.whyHold, n.changeMind, n.updatedAt].map(csvCell).join(','));
  }
  lines.push('', '# settings', 'key,value');
  for (const [k, v] of Object.entries(b.settings)) lines.push([k, v].map(csvCell).join(','));
  const csv = lines.join('\n') + '\n';
  if (/phase9_exec_keys/.test(csv)) throw new Error('Export contains key vault');
  return csv;
}
