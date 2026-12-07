// Phase 8 — Cold vs Hot wallet split, per-class custody limits and Gas Guard (move only when fee ≤ 0.5 %).
import type { CustodyTag } from './prefs';

export type Custody = 'COLD' | 'HOT' | 'DEFI';
export type CustodyClass = 'CORE_BTC' | 'SATELLITE' | 'HIGH_BETA' | 'STOCKS' | 'COMMODITY' | 'OTHER';

export interface CustodyLimit {
  coldMinPct: number;
  defiMaxPct: number;
  hotMaxPct: number;
  labelSk: string;
}
export const CUSTODY_LIMITS: Record<Exclude<CustodyClass, 'OTHER'>, CustodyLimit> = {
  CORE_BTC: { coldMinPct: 67, defiMaxPct: 33, hotMaxPct: 15, labelSk: 'Core BTC' },
  SATELLITE: { coldMinPct: 67, defiMaxPct: 33, hotMaxPct: 15, labelSk: 'Satelity' },
  HIGH_BETA: { coldMinPct: 80, defiMaxPct: 0, hotMaxPct: 20, labelSk: 'High-Beta' },
  STOCKS: { coldMinPct: 75, defiMaxPct: 0, hotMaxPct: 25, labelSk: 'Akcie & ETF' },
  COMMODITY: { coldMinPct: 80, defiMaxPct: 0, hotMaxPct: 20, labelSk: 'Komodity' },
};
export const GAS_GUARD_MAX_FEE_PCT = 0.5;
/** same cost model as the Phase 7 Loan Shifter: gas per tx + 0.05 % bridge when the target is another chain */
export const GAS_PER_TX_USD: Record<string, number> = { BTC: 1.5, ETHEREUM: 3, ARBITRUM: 0.05, BASE: 0.05, SOLANA: 0.01, OPTIMISM: 0.05, POLYGON: 0.02, ROBINHOOD: 0.05 };
export const BRIDGE_FEE_PCT = 0.05;

export function custodyClass(symbol: string): CustodyClass {
  const s = symbol.trim();
  if (['BTC', 'WBTC', 'cbBTC', 'tBTC'].includes(s)) return 'CORE_BTC';
  if (['ETH', 'wstETH', 'SOL', 'JitoSOL', 'LINK', 'AAVE'].includes(s)) return 'SATELLITE';
  if (['HYPE', 'UNI', 'NEAR', 'PENDLE'].includes(s)) return 'HIGH_BETA';
  if (['PAXG', 'XAUT', 'GLDx'].includes(s)) return 'COMMODITY';
  if (/x$/.test(s) || s === 'bCSPX') return 'STOCKS';
  return 'OTHER';
}

/** Default: every read-only address is Cold, the DeFi Saver Smart Wallet is DeFi; user tags override Cold/Hot. */
export function walletCustody(walletType: string, override: CustodyTag | undefined): Custody {
  if (walletType === 'DEFI_SAVER_ARBITRUM') return 'DEFI';
  return override ?? 'COLD';
}

export interface CustodyHolding {
  symbol: string;
  qty: number;
  usd: number;
  custody: Custody;
  network: string;
  walletLabel: string;
}

export interface ClassSplit {
  cls: Exclude<CustodyClass, 'OTHER'>;
  totalUsd: number;
  coldUsd: number;
  hotUsd: number;
  defiUsd: number;
  coldPct: number;
  hotPct: number;
  defiPct: number;
  breaches: string[];
}

export function splitByClass(h: readonly CustodyHolding[]): ClassSplit[] {
  const out: ClassSplit[] = [];
  for (const cls of Object.keys(CUSTODY_LIMITS) as Array<Exclude<CustodyClass, 'OTHER'>>) {
    const rows = h.filter((x) => custodyClass(x.symbol) === cls && x.usd > 0);
    const sum = (c: Custody) => rows.filter((r) => r.custody === c).reduce((a, r) => a + r.usd, 0);
    const coldUsd = sum('COLD'), hotUsd = sum('HOT'), defiUsd = sum('DEFI');
    const totalUsd = coldUsd + hotUsd + defiUsd;
    if (!(totalUsd > 0)) continue;
    const pct = (x: number) => (x / totalUsd) * 100;
    const L = CUSTODY_LIMITS[cls];
    const breaches: string[] = [];
    if (pct(coldUsd) < L.coldMinPct - 0.05) breaches.push(`Cold ${pct(coldUsd).toFixed(1)} % < min ${L.coldMinPct} %`);
    if (pct(hotUsd) > L.hotMaxPct + 0.05) breaches.push(`Hot ${pct(hotUsd).toFixed(1)} % > max ${L.hotMaxPct} %`);
    if (pct(defiUsd) > L.defiMaxPct + 0.05) breaches.push(`DeFi ${pct(defiUsd).toFixed(1)} % > max ${L.defiMaxPct} %`);
    out.push({ cls, totalUsd, coldUsd, hotUsd, defiUsd, coldPct: pct(coldUsd), hotPct: pct(hotUsd), defiPct: pct(defiUsd), breaches });
  }
  return out;
}

export interface TransferCard {
  symbol: string;
  qty: number;
  usd: number;
  fromSk: string;
  toSk: string;
  feeUsd: number;
  feePct: number;
  reasonSk: string;
}

/**
 * Gas Guard: for every class over its Hot cap, move the exact qty back to Cold — from the largest Hot holding —
 * only when the estimated fee is ≤ 0.5 % of the amount. Returns the cards that pass the guard + the blocked count.
 */
export function planCustodyMoves(h: readonly CustodyHolding[], coldTargetNetwork: (symbol: string, from: string) => string): { cards: TransferCard[]; blockedSk: string[] } {
  const cards: TransferCard[] = [];
  const blockedSk: string[] = [];
  for (const c of splitByClass(h)) {
    const L = CUSTODY_LIMITS[c.cls];
    const excessUsd = c.hotUsd - (L.hotMaxPct / 100) * c.totalUsd;
    if (!(excessUsd > 0.5)) continue;
    const src = h.filter((x) => custodyClass(x.symbol) === c.cls && x.custody === 'HOT' && x.usd > 0).sort((a, b) => b.usd - a.usd)[0];
    if (!src) continue;
    const moveUsd = Math.min(excessUsd, src.usd);
    const px = src.usd / src.qty;
    const qty = Math.ceil((moveUsd / px) * 1e6) / 1e6;
    const target = coldTargetNetwork(src.symbol, src.network);
    const feeUsd = (GAS_PER_TX_USD[src.network] ?? 0.5) + (target !== src.network ? (moveUsd * BRIDGE_FEE_PCT) / 100 + (GAS_PER_TX_USD[target] ?? 0.5) : 0);
    const feePct = (feeUsd / moveUsd) * 100;
    const card: TransferCard = {
      symbol: src.symbol,
      qty,
      usd: moveUsd,
      fromSk: `Hot · ${src.walletLabel} (${src.network})`,
      toSk: `Cold (${target})`,
      feeUsd,
      feePct,
      reasonSk: `${L.labelSk}: Hot ${c.hotPct.toFixed(1)} % > max ${L.hotMaxPct} %`,
    };
    if (feePct <= GAS_GUARD_MAX_FEE_PCT) cards.push(card);
    else blockedSk.push(`${src.symbol}: presun $${moveUsd.toFixed(2)} by stál ${feePct.toFixed(2)} % > 0.5 % — počkaj na väčšiu sumu.`);
  }
  return { cards, blockedSk };
}

/** Per-asset "Cold X % · Hot/DeFi Y %" */
export function perAssetSplit(h: readonly CustodyHolding[]): Array<{ symbol: string; coldPct: number; hotDefiPct: number; usd: number }> {
  const m = new Map<string, { cold: number; other: number }>();
  for (const x of h) {
    if (!(x.usd > 0)) continue;
    const e = m.get(x.symbol) ?? { cold: 0, other: 0 };
    if (x.custody === 'COLD') e.cold += x.usd;
    else e.other += x.usd;
    m.set(x.symbol, e);
  }
  return [...m.entries()]
    .map(([symbol, e]) => ({ symbol, usd: e.cold + e.other, coldPct: (e.cold / (e.cold + e.other)) * 100, hotDefiPct: (e.other / (e.cold + e.other)) * 100 }))
    .sort((a, b) => b.usd - a.usd);
}
