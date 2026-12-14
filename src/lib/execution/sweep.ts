// Phase 9 — "📤 PRESUN NA COLD" notice: a single spot token balance on Hyperliquid / Lighter ≥ $500 and above the
// bridge minimum. Notice only — the app never withdraws or signs transfers.
export const SWEEP_MIN_USD = 500;

export interface SweepBalance {
  exchange: 'Hyperliquid' | 'Lighter';
  token: string;
  qty: number;
  priceUsd: number | null;
}

export interface SweepNotice {
  exchange: string;
  token: string;
  usd: number;
  targetToken: string;
  targetNetwork: string;
  textSk: string;
}

const TARGET: Record<string, [string, string, number]> = {
  // token on exchange → [target token, target network, bridge minimum USD]
  UBTC: ['BTC', 'Bitcoin Cold Wallet', 20],
  UETH: ['wstETH', 'Arbitrum Self-Custody', 20],
  USOL: ['SOL', 'Solana Self-Custody', 20],
  HYPE: ['HYPE', 'Hyperliquid Spot → Self-Custody', 20],
  XAUT0: ['XAUT0 / PAXG', 'Arbitrum Trezor (zlato)', 20],
  ETH: ['wstETH', 'Arbitrum Self-Custody', 20],
  UNI: ['UNI', 'Arbitrum Self-Custody', 20],
  XAUT: ['XAUT0 / PAXG', 'Arbitrum Trezor (zlato)', 20],
};

export function planSweeps(balances: readonly SweepBalance[]): SweepNotice[] {
  const out: SweepNotice[] = [];
  for (const b of balances) {
    if (!b.priceUsd || !(b.priceUsd > 0) || !(b.qty > 0)) continue;
    const usd = b.qty * b.priceUsd;
    const t = TARGET[b.token];
    if (!t) continue;
    if (usd >= SWEEP_MIN_USD && usd > t[2]) {
      out.push({ exchange: b.exchange, token: b.token, usd: Math.round(usd * 100) / 100, targetToken: t[0], targetNetwork: t[1], textSk: `📤 PRESUN NA COLD: ${b.token} $${usd.toFixed(2)} na ${b.exchange} → ${t[0]} · ${t[1]} (aplikácia nikdy nevyberá — presun urob ručne).` });
    }
  }
  return out;
}
