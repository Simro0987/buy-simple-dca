// Phase 8.5 — unified dual-engine budget: crypto orders + RWA orders + Trezor = weekly deposit (to the cent),
// with the minimum buy / gas guard (min $20 per Solana / L2 transaction, costs ≤ 0.5 %).
export const MIN_TX_USD = 20;
export const MAX_COST_PCT = 0.5;
/** estimated swap cost per transaction on Solana / L2 (gas + typical fee), same model as the Phase 8 Gas Guard */
export const TX_COST_USD = 0.05;

const cents = (x: number) => Math.round(x * 100);
const usd = (c: number) => c / 100;

export function costPct(amountUsd: number): number {
  return amountUsd > 0 ? (TX_COST_USD / amountUsd) * 100 : Infinity;
}
export function txAllowed(amountUsd: number): boolean {
  return amountUsd >= MIN_TX_USD && costPct(amountUsd) <= MAX_COST_PCT;
}

export interface EngineBudgets {
  depositUsd: number;
  cryptoUsd: number;
  rwaUsd: number;
  trezorUsd: number;
}

/** Cent-exact split of the weekly deposit: crypto (+ RWA→BTC) / RWA stocks / Trezor. */
export function splitDepositCents(depositUsd: number, split: { crypto: number; rwaStocks: number; rwaToBtc: number; trezor: number }): EngineBudgets {
  const dep = cents(Math.max(0, depositUsd));
  const crypto = Math.round(dep * (split.crypto + split.rwaToBtc));
  const rwa = Math.round(dep * split.rwaStocks);
  return { depositUsd: usd(dep), cryptoUsd: usd(crypto), rwaUsd: usd(rwa), trezorUsd: usd(dep - crypto - rwa) };
}

export interface Weighted {
  symbol: string;
  weightUsd: number;
}

/**
 * Splits `amountUsd` across weighted orders (input order = priority, #1 = best ranked).
 *  · amount < 2 × $20 → no split: the whole amount goes to #1.
 *  · otherwise proportional, then every piece < $20 is merged into #1 (largest first) so no micro-buys remain.
 *  · pieces are cent-exact and sum to amountUsd.
 */
export function allocateWithMinBuy(amountUsd: number, orders: readonly Weighted[]): Array<{ symbol: string; usd: number }> {
  const total = cents(Math.max(0, amountUsd));
  const list = orders.filter((o) => o.weightUsd > 0);
  if (total <= 0) return [];
  if (list.length === 0) return [];
  if (list.length === 1 || usd(total) < 2 * MIN_TX_USD) return [{ symbol: list[0].symbol, usd: usd(total) }];
  const wsum = list.reduce((a, o) => a + o.weightUsd, 0);
  const parts = list.map((o) => Math.floor((total * o.weightUsd) / wsum));
  let rest = total - parts.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i] += 1;
  const min = cents(MIN_TX_USD);
  // #1 = largest piece (ties → first)
  let top = 0;
  parts.forEach((p, i) => {
    if (p > parts[top]) top = i;
  });
  const out = parts.map((p, i) => ({ symbol: list[i].symbol, c: p, i }));
  for (const o of out) {
    if (o.i !== top && o.c > 0 && o.c < min) {
      out[top].c += o.c;
      o.c = 0;
    }
  }
  if (out[top].c < min) {
    // even #1 is below the minimum → everything to #1
    for (const o of out) if (o.i !== top) {
      out[top].c += o.c;
      o.c = 0;
    }
  }
  return out.filter((o) => o.c > 0).map((o) => ({ symbol: o.symbol, usd: usd(o.c) }));
}
