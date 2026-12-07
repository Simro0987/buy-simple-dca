// Phase 8 — ETF look-through + Single-Company Cap (weights from data/etf-holdings.json, never hardcoded).
//   effective exposure ($) = direct ($) + Σ (ETF $ × weight)
//   cap per company: ≤ 15 % of the stock/RWA part AND ≤ 5 % of the total portfolio.
export const COMPANY_CAP_OF_STOCKS = 0.15;
export const COMPANY_CAP_OF_TOTAL = 0.05;
/** caps start once the stock part is meaningful (otherwise the very first buy could never pass a % cap) */
export const CAP_MIN_STOCK_USD = 2000;

export interface EtfHoldingsFile {
  generatedAt?: string;
  etfs: Record<string, { yahoo?: string; top: Array<{ symbol: string; name?: string; weightPct: number }> }>;
}

const ALIAS: Record<string, string> = { GOOG: 'GOOGL', 'BRK-B': 'BRK.B', 'BRK B': 'BRK.B' };
/** 'AAPLx' / 'AAPL' / 'GOOG' → canonical company ticker */
export function companyKey(sym: string): string {
  const t = sym.trim();
  const s = (t.length > 1 && t.endsWith('x') ? t.slice(0, -1) : t).toUpperCase();
  return ALIAS[s] ?? s;
}

export interface StockPosition {
  /** token symbol, e.g. 'SPYx', 'AAPLx' */
  symbol: string;
  usd: number;
}

export interface Exposure {
  company: string;
  directUsd: number;
  viaEtfUsd: number;
  effectiveUsd: number;
}

export function effectiveExposure(positions: readonly StockPosition[], file: EtfHoldingsFile | null): Exposure[] {
  const m = new Map<string, Exposure>();
  const add = (company: string, direct: number, via: number) => {
    const e = m.get(company) ?? { company, directUsd: 0, viaEtfUsd: 0, effectiveUsd: 0 };
    e.directUsd += direct;
    e.viaEtfUsd += via;
    e.effectiveUsd = e.directUsd + e.viaEtfUsd;
    m.set(company, e);
  };
  for (const p of positions) {
    if (!(p.usd > 0)) continue;
    const etf = file?.etfs?.[p.symbol];
    if (etf) for (const h of etf.top) add(companyKey(h.symbol), 0, (p.usd * h.weightPct) / 100);
    else add(companyKey(p.symbol), p.usd, 0);
  }
  return [...m.values()].sort((a, b) => b.effectiveUsd - a.effectiveUsd);
}

export function companyCapUsd(stockPartUsd: number, totalUsd: number): number {
  return Math.min(COMPANY_CAP_OF_STOCKS * stockPartUsd, COMPANY_CAP_OF_TOTAL * totalUsd);
}

export interface CapResult {
  allowedUsd: number;
  requestedUsd: number;
  limited: boolean;
  /** company that binds the cap (null = free) */
  bindingCompany: string | null;
  noteSk: string | null;
}

/**
 * Reduces a buy so no company exceeds the cap after the buy (stock part and total both grow by the buy).
 * Binary search on the allowed amount (monotone), 1-cent precision.
 */
export function capBuy(
  buy: StockPosition,
  positions: readonly StockPosition[],
  file: EtfHoldingsFile | null,
  stockPartUsd: number,
  totalUsd: number,
): CapResult {
  const req = Math.max(0, buy.usd);
  if (stockPartUsd + req < CAP_MIN_STOCK_USD) return { allowedUsd: req, requestedUsd: req, limited: false, bindingCompany: null, noteSk: null };
  const ok = (x: number) => {
    const exp = effectiveExposure([...positions, { symbol: buy.symbol, usd: x }], file);
    const cap = companyCapUsd(stockPartUsd + x, totalUsd + x);
    const over = exp.find((e) => e.effectiveUsd > cap + 0.005);
    return over ? over.company : null;
  };
  // cap only matters for companies this buy touches
  const touched = new Set(effectiveExposure([{ symbol: buy.symbol, usd: 1 }], file).map((e) => e.company));
  const binding = (x: number) => {
    const c = ok(x);
    return c && touched.has(c) ? c : null;
  };
  if (!binding(req)) return { allowedUsd: req, requestedUsd: req, limited: false, bindingCompany: null, noteSk: null };
  let lo = 0, hi = req;
  for (let k = 0; k < 40 && hi - lo > 0.01; k++) {
    const mid = (lo + hi) / 2;
    if (binding(mid)) hi = mid;
    else lo = mid;
  }
  const allowed = Math.floor(lo * 100) / 100;
  const company = binding(req)!;
  return {
    allowedUsd: allowed,
    requestedUsd: req,
    limited: true,
    bindingCompany: company,
    noteSk: `Strop 1 firmy (${company}: ≤ 15 % akcií / ≤ 5 % portfólia) → nákup znížený na $${allowed.toFixed(2)}, zvyšok $${(req - allowed).toFixed(2)} presmerovaný.`,
  };
}

/** "Reálna expozícia s ETF: 11.4 % z akcií (strop 15 %)" for the largest company. */
export function exposureLineSk(exp: readonly Exposure[], stockPartUsd: number): string | null {
  const top = exp[0];
  if (!top || !(stockPartUsd > 0)) return null;
  const pct = (top.effectiveUsd / stockPartUsd) * 100;
  return `Reálna expozícia s ETF: ${top.company} ${pct.toFixed(1)} % z akcií (strop 15 %)`;
}
