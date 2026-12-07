// Phase 7 — quiet DeFi optimizer ("Loan Shifter") over DefiLlama Yields (free endpoints, pure, no I/O).
// /poolsBorrow is a paid endpoint → we join the free /lendBorrow (borrow side, keyed by pool id) with /pools.
//
// Honest data notes (what the free API does / does not publish):
//  · No 7-day borrow average in the free API → spot `apyBaseBorrow − apyRewardBorrow` (net borrow cost).
//  · No per-pool liquidation threshold → DefiLlama `ltv` (max LTV; Morpho = LLTV) is the comparable proxy,
//    compared against the same field of the current Aave V3 market.
//  · Utilization = totalBorrowUsd / totalSupplyUsd of the debt market (Aave / Compound: the stablecoin reserve;
//    Fluid / Morpho isolated markets: the market row as published).

export type ShifterProtocol = 'Aave V3' | 'Fluid' | 'Morpho Blue' | 'Compound V3';
export type ShifterChain = 'Arbitrum' | 'Base' | 'Optimism';
export type ShifterCollateral = 'WBTC' | 'cbBTC' | 'wstETH' | 'weETH';
export type ShifterDebt = 'USDC' | 'USDT' | 'EURC' | 'EURe';

export const SHIFTER_PROTOCOLS: Readonly<Record<string, ShifterProtocol>> = {
  'aave-v3': 'Aave V3',
  'fluid-lending': 'Fluid',
  'morpho-blue': 'Morpho Blue',
  'compound-v3': 'Compound V3',
};
export const SHIFTER_CHAINS: readonly ShifterChain[] = ['Arbitrum', 'Base', 'Optimism'];
const COLL: Readonly<Record<string, ShifterCollateral>> = { WBTC: 'WBTC', CBBTC: 'cbBTC', WSTETH: 'wstETH', WEETH: 'weETH' };
const DEBT: Readonly<Record<string, ShifterDebt>> = { USDC: 'USDC', USDT: 'USDT', USDT0: 'USDT', EURC: 'EURC', EURE: 'EURe' };
export const COLLATERAL_FAMILY: Readonly<Record<ShifterCollateral, 'BTC' | 'ETH'>> = { WBTC: 'BTC', cbBTC: 'BTC', wstETH: 'ETH', weETH: 'ETH' };

// Rules (Ryan's spec)
export const USD_MIN_TVL = 10_000_000;
export const USD_MAX_UTIL_PCT = 85;
export const USD_MIN_DIFF_PCT = 1.5;
export const EUR_FX_PREMIUM_PCT = 3.5;
export const EUR_MIN_DISCOUNT_PCT = 4.0;
export const EUR_MIN_TVL = 2_000_000;
export const EUR_MAX_UTIL_PCT = 75;
export const MAX_PAYBACK_DAYS = 60;
export const MIN_SAVINGS_USD_YR = 50;
// Cost model (estimates, shown as such in the UI)
export const SLIPPAGE_FLASHLOAN_PCT = 0.1;
export const L2_TX_GAS_USD = 0.5;
export const BRIDGE_COST_PCT = 0.05;
export const FX_BADGE_SK = 'FX riziko (EUR/USD)';
export const OPTIMAL_SK = 'Aktuálna pozícia je optimálna — presun by sa teraz neoplatil.';

export interface LlamaPoolLite {
  pool: string;
  chain: string;
  project: string;
  symbol: string;
  tvlUsd?: number | null;
  poolMeta?: string | null;
}
export interface LlamaLendBorrowLite {
  pool: string;
  apyBaseBorrow?: number | null;
  apyRewardBorrow?: number | null;
  totalSupplyUsd?: number | null;
  totalBorrowUsd?: number | null;
  ltv?: number | null;
  borrowable?: boolean | null;
  mintedCoin?: string | null;
}

export interface ShifterMarket {
  id: string;
  protocol: ShifterProtocol;
  chain: ShifterChain;
  collateral: ShifterCollateral;
  debt: ShifterDebt;
  /** net borrow cost % (base − rewards) */
  borrowApyPct: number;
  /** DefiLlama ltv × 100 (LT proxy) */
  maxLtvPct: number;
  tvlUsd: number;
  utilizationPct: number | null;
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const up = (s: string | null | undefined) => (s ?? '').toUpperCase().trim();
const util = (r: LlamaLendBorrowLite) => (fin(r.totalSupplyUsd) && r.totalSupplyUsd > 0 && fin(r.totalBorrowUsd) ? (r.totalBorrowUsd / r.totalSupplyUsd) * 100 : null);
const net = (r: LlamaLendBorrowLite) => (fin(r.apyBaseBorrow) ? r.apyBaseBorrow - (fin(r.apyRewardBorrow) ? r.apyRewardBorrow : 0) : null);

/** Join /pools + /lendBorrow into (collateral → debt) markets for the allowed protocols / chains / assets. */
export function buildShifterMarkets(pools: readonly LlamaPoolLite[], lendBorrow: readonly LlamaLendBorrowLite[]): ShifterMarket[] {
  const lb = new Map(lendBorrow.map((r) => [r.pool, r]));
  type Row = { p: LlamaPoolLite; r: LlamaLendBorrowLite; protocol: ShifterProtocol; chain: ShifterChain };
  const rows: Row[] = [];
  for (const p of pools) {
    const protocol = SHIFTER_PROTOCOLS[p.project];
    const chain = SHIFTER_CHAINS.find((c) => c === p.chain);
    const r = lb.get(p.pool);
    if (protocol && chain && r) rows.push({ p, r, protocol, chain });
  }
  const out: ShifterMarket[] = [];
  const push = (m: Omit<ShifterMarket, 'id'>) => {
    if (!(m.maxLtvPct > 0) || !fin(m.borrowApyPct) || m.borrowApyPct < 0) return;
    const id = `${m.protocol}|${m.chain}|${m.collateral}|${m.debt}`;
    const dup = out.findIndex((x) => x.id === id);
    if (dup >= 0) {
      // same pair listed twice (e.g. two Compound markets) → keep the safer (higher LTV), then deeper one
      const x = out[dup];
      if (m.maxLtvPct > x.maxLtvPct || (m.maxLtvPct === x.maxLtvPct && m.tvlUsd > x.tvlUsd)) out[dup] = { ...m, id };
      return;
    }
    out.push({ ...m, id });
  };
  // isolated markets: row symbol = collateral, mintedCoin = debt
  for (const { p, r, protocol, chain } of rows) {
    if (protocol !== 'Fluid' && protocol !== 'Morpho Blue') continue;
    const collateral = COLL[up(p.symbol)];
    const debt = DEBT[up(r.mintedCoin)];
    const b = net(r);
    if (!collateral || !debt || b === null || r.borrowable === false) continue;
    push({ protocol, chain, collateral, debt, borrowApyPct: b, maxLtvPct: (r.ltv ?? 0) * 100, tvlUsd: r.totalSupplyUsd ?? 0, utilizationPct: util(r) });
  }
  // pooled markets: collateral reserve (ltv) × stablecoin reserve (borrow side)
  for (const protocol of ['Aave V3', 'Compound V3'] as const) {
    for (const chain of SHIFTER_CHAINS) {
      const here = rows.filter((x) => x.protocol === protocol && x.chain === chain);
      const debtRows = new Map<ShifterDebt, Row>();
      for (const x of here) {
        const d = DEBT[up(x.p.symbol)];
        if (!d || x.r.borrowable === false || net(x.r) === null) continue;
        const cur = debtRows.get(d);
        if (!cur || (x.r.totalSupplyUsd ?? 0) > (cur.r.totalSupplyUsd ?? 0)) debtRows.set(d, x);
      }
      for (const x of here) {
        const collateral = COLL[up(x.p.symbol)];
        if (!collateral || !fin(x.r.ltv) || x.r.ltv <= 0) continue;
        // Compound V3: each collateral row belongs to one base market ("USDC-pool")
        const only = protocol === 'Compound V3' ? DEBT[up((x.p.poolMeta ?? '').replace(/-POOL$/i, ''))] : null;
        for (const [debt, d] of debtRows) {
          if (protocol === 'Compound V3' && only !== debt) continue;
          push({ protocol, chain, collateral, debt, borrowApyPct: net(d.r)!, maxLtvPct: x.r.ltv * 100, tvlUsd: d.r.totalSupplyUsd ?? 0, utilizationPct: util(d.r) });
        }
      }
    }
  }
  return out;
}

export interface ShiftPosition {
  protocol: ShifterProtocol;
  chain: ShifterChain;
  collateral: ShifterCollateral;
  debt: ShifterDebt;
  collateralUsd: number;
  debtUsd: number;
  /** fallback current borrow APY when the current market is not in the DefiLlama set */
  currentBorrowApyPct?: number | null;
}

export interface ShiftCandidate {
  market: ShifterMarket;
  /** borrow cost incl. FX premium for EUR debt */
  effectiveApyPct: number;
  fxRisk: boolean;
  savingsUsdYr: number;
  costUsd: number;
  paybackDays: number | null;
}

export type ShiftStatus = 'SHIFT' | 'OPTIMAL' | 'OPEN' | 'NO_DATA';
export interface ShiftPlan {
  status: ShiftStatus;
  headlineSk: string;
  current: ShifterMarket | null;
  currentApyPct: number | null;
  best: ShiftCandidate | null;
  alternatives: ShiftCandidate[];
  assumptionsSk: string[];
}

export const SHIFTER_ASSUMPTIONS_SK: readonly string[] = [
  'DefiLlama /poolsBorrow je platené → /lendBorrow + /pools (zdarma).',
  '7D priemer borrow APY nie je vo free API → spot APY (base − odmeny).',
  'Liquidation Threshold nie je vo free API → porovnanie cez max LTV (Morpho = LLTV).',
  `Náklady presunu = gas ~$${L2_TX_GAS_USD}/tx (L2) + ${SLIPPAGE_FLASHLOAN_PCT} % flashloan/swap + bridge ${BRIDGE_COST_PCT} % (iná sieť) — odhad.`,
];

export function shiftCostUsd(from: Pick<ShiftPosition, 'chain' | 'collateral' | 'collateralUsd' | 'debtUsd'>, to: ShifterMarket): number {
  const crossChain = from.chain !== to.chain;
  const swapCollateral = from.collateral !== to.collateral;
  const txs = crossChain ? 4 : 1;
  const flashBase = from.debtUsd + (swapCollateral ? from.collateralUsd : 0);
  return txs * L2_TX_GAS_USD + (SLIPPAGE_FLASHLOAN_PCT / 100) * flashBase + (crossChain ? (BRIDGE_COST_PCT / 100) * from.collateralUsd : 0);
}

const isEur = (d: ShifterDebt) => d === 'EURC' || d === 'EURe';

export function planLoanShift(markets: readonly ShifterMarket[], pos: ShiftPosition): ShiftPlan {
  const family = COLLATERAL_FAMILY[pos.collateral];
  const current = markets.find((m) => m.protocol === pos.protocol && m.chain === pos.chain && m.collateral === pos.collateral && m.debt === pos.debt) ?? null;
  const currentApy = current?.borrowApyPct ?? (fin(pos.currentBorrowApyPct) ? pos.currentBorrowApyPct : null);
  const assumptionsSk = [...SHIFTER_ASSUMPTIONS_SK];
  if (markets.length === 0 || currentApy === null) {
    return { status: 'NO_DATA', headlineSk: 'DefiLlama dáta nedostupné — optimalizátor čaká.', current, currentApyPct: null, best: null, alternatives: [], assumptionsSk };
  }
  const floorLtv = current?.maxLtvPct ?? 0;
  const pool = markets.filter((m) => COLLATERAL_FAMILY[m.collateral] === family && m.id !== current?.id && m.maxLtvPct >= floorLtv);
  const usd = pool.filter((m) => !isEur(m.debt) && m.tvlUsd >= USD_MIN_TVL && m.utilizationPct !== null && m.utilizationPct <= USD_MAX_UTIL_PCT);
  const bestUsdApy = Math.min(currentApy, ...usd.map((m) => m.borrowApyPct));
  const eur = pool.filter(
    (m) => isEur(m.debt) && m.tvlUsd >= EUR_MIN_TVL && m.utilizationPct !== null && m.utilizationPct <= EUR_MAX_UTIL_PCT && m.borrowApyPct <= bestUsdApy - EUR_MIN_DISCOUNT_PCT,
  );
  const empty = !(pos.debtUsd > 0) && !(pos.collateralUsd > 0);
  const cands: ShiftCandidate[] = [...usd, ...eur].map((m) => {
    const fx = isEur(m.debt);
    const eff = m.borrowApyPct + (fx ? EUR_FX_PREMIUM_PCT : 0);
    const savings = (Math.max(0, pos.debtUsd) * (currentApy - eff)) / 100;
    const cost = empty ? 0 : shiftCostUsd(pos, m);
    return { market: m, effectiveApyPct: eff, fxRisk: fx, savingsUsdYr: savings, costUsd: cost, paybackDays: savings > 0 ? (cost / savings) * 365 : null };
  });
  if (empty) {
    const currentSafe = current && current.tvlUsd >= USD_MIN_TVL && current.utilizationPct !== null && current.utilizationPct <= USD_MAX_UTIL_PCT;
    const ranked = [...cands, ...(currentSafe ? [{ market: current!, effectiveApyPct: current!.borrowApyPct, fxRisk: false, savingsUsdYr: 0, costUsd: 0, paybackDays: null }] : [])].sort(
      (a, b) => a.effectiveApyPct - b.effectiveApyPct || b.market.tvlUsd - a.market.tvlUsd,
    );
    const best = ranked[0] ?? null;
    return {
      status: best ? 'OPEN' : 'NO_DATA',
      headlineSk: best ? `Nová pozícia: najvýhodnejší bezpečný protokol — ${best.market.protocol} (${best.market.chain}) ${best.market.collateral}/${best.market.debt}` : 'Žiadny bezpečný protokol nesplnil pravidlá.',
      current,
      currentApyPct: currentApy,
      best,
      alternatives: ranked.slice(1, 3),
      assumptionsSk,
    };
  }
  const ok = cands
    .filter((c) => (c.fxRisk || currentApy - c.effectiveApyPct >= USD_MIN_DIFF_PCT) && c.savingsUsdYr >= MIN_SAVINGS_USD_YR && c.paybackDays !== null && c.paybackDays <= MAX_PAYBACK_DAYS)
    .sort((a, b) => b.savingsUsdYr - b.costUsd - (a.savingsUsdYr - a.costUsd));
  const best = ok[0] ?? null;
  return {
    status: best ? 'SHIFT' : 'OPTIMAL',
    headlineSk: best
      ? `Presun na ${best.market.protocol} (${best.market.chain}) ${best.market.collateral}/${best.market.debt}: úspora ~$${Math.round(best.savingsUsdYr)}/rok, návratnosť ${Math.ceil(best.paybackDays!)} d`
      : OPTIMAL_SK,
    current,
    currentApyPct: currentApy,
    best,
    alternatives: ok.slice(1, 3),
    assumptionsSk,
  };
}
