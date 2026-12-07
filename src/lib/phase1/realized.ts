// Phase 1 — cumulative "Vybrané zisky" (realized profits) from the journal, including tokens that
// were later removed from the portfolio. Profit = proceeds − WACB cost of the sold quantity.

export interface JournalTxLike {
  created_at: string;
  tx_type: string;
  asset_symbol: string;
  quantity: number;
  price_usd: number;
  total_usd: number;
  note: string | null;
}

export interface RealizedProfits {
  totalUsd: number;
  bySymbol: Record<string, number>;
}

const BUY_TYPES = new Set(['BUY_DCA', 'BUY_LIMIT']);
const SELL_TYPES = new Set(['ROTATE_TO_BTC', 'DRIP_OUT_VAULT']);

export function computeRealizedProfits(txs: readonly JournalTxLike[]): RealizedProfits {
  const sorted = [...txs].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const pos: Record<string, { qty: number; cost: number }> = {};
  const bySymbol: Record<string, number> = {};
  for (const t of sorted) {
    const sym = t.asset_symbol;
    const p = (pos[sym] ??= { qty: 0, cost: 0 });
    const q = Math.abs(t.quantity);
    if (BUY_TYPES.has(t.tx_type)) {
      p.qty += q;
      p.cost += Math.abs(t.total_usd);
    } else if (SELL_TYPES.has(t.tx_type)) {
      // receive legs of a rotation (e.g. "Prijaté sUSDS…") are inflows, not sales
      if (t.note && t.note.startsWith('Prijaté')) continue;
      if (q <= 0 || p.qty <= 0) continue;
      const sold = Math.min(q, p.qty);
      const wacb = p.cost / p.qty;
      const proceeds = (Math.abs(t.total_usd) * sold) / q;
      const profit = proceeds - wacb * sold;
      p.cost -= wacb * sold;
      p.qty -= sold;
      if (profit > 0) bySymbol[sym] = Math.round(((bySymbol[sym] ?? 0) + profit) * 100) / 100;
    }
  }
  const totalUsd = Math.round(Object.values(bySymbol).reduce((s, v) => s + v, 0) * 100) / 100;
  return { totalUsd, bySymbol };
}

/** ISO week key (YYYY-Www) used for the "Nenaplnil → next week" carry-over. */
export function isoWeekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

export interface CarryOver {
  usd: number;
  targetWeek: string;
}

export function carryForWeek(carry: CarryOver | null | undefined, now: Date): number {
  return carry && carry.targetWeek === isoWeekKey(now) && carry.usd > 0 ? carry.usd : 0;
}
