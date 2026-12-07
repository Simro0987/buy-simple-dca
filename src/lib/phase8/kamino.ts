// Phase 8 — live Kamino (Solana) position, read-only via the public Kamino API (CORS *, no key).
export const KAMINO_MAIN_MARKET = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF';
export const KAMINO_JITOSOL_RESERVE = 'EVbyPKrHG6WBfm4dLxLMJpUDY43cCAcHSpV3KYjKsktW';
export const JITOSOL_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';
export const SOL_GAS_RESERVE = 0.05;

export interface KaminoPosition {
  wallet: string;
  jitoCollateralUsd: number;
  totalDepositUsd: number;
  debtUsd: number;
  ltvPct: number;
  liquidationLtvPct: number;
  leverage: number;
  obligations: number;
}

interface RawObligation {
  state?: { deposits?: Array<{ depositReserve?: string; marketValueSf?: string }> };
  refreshedStats?: Record<string, string | number>;
}

const n = (v: unknown) => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(x) ? x : 0;
};

/** Aggregates every obligation of the wallet; JitoSOL collateral = its share of deposit market value. */
export function parseKaminoObligations(wallet: string, raw: unknown): KaminoPosition | null {
  if (!Array.isArray(raw)) return null;
  let dep = 0, debt = 0, jito = 0, liqW = 0;
  for (const o of raw as RawObligation[]) {
    const st = o.refreshedStats ?? {};
    const d = n(st.userTotalDeposit);
    const deps = (o.state?.deposits ?? []).filter((x) => x.depositReserve && x.depositReserve !== '11111111111111111111111111111111');
    const totalSf = deps.reduce((a, x) => a + n(x.marketValueSf), 0);
    const jSf = deps.filter((x) => x.depositReserve === KAMINO_JITOSOL_RESERVE).reduce((a, x) => a + n(x.marketValueSf), 0);
    dep += d;
    debt += n(st.userTotalBorrow);
    jito += totalSf > 0 ? (d * jSf) / totalSf : 0;
    liqW += d * n(st.liquidationLtv);
  }
  const ltv = dep > 0 ? (debt / dep) * 100 : 0;
  return {
    wallet,
    jitoCollateralUsd: jito,
    totalDepositUsd: dep,
    debtUsd: debt,
    ltvPct: ltv,
    liquidationLtvPct: dep > 0 ? (liqW / dep) * 100 : 0,
    leverage: dep - debt > 0 ? dep / (dep - debt) : 1,
    obligations: raw.length,
  };
}

/** Liquidation price of the collateral token (stable debt): P_liq = P × LTV / liqLTV. */
export function kaminoLiquidationPrice(priceUsd: number | null, p: KaminoPosition | null): number | null {
  if (!priceUsd || !p || p.debtUsd <= 0 || p.liquidationLtvPct <= 0) return null;
  return (priceUsd * p.ltvPct) / p.liquidationLtvPct;
}

export async function fetchKaminoPosition(wallet: string, signal?: AbortSignal): Promise<KaminoPosition | null> {
  const r = await fetch(`https://api.kamino.finance/kamino-market/${KAMINO_MAIN_MARKET}/users/${wallet}/obligations`, { signal });
  if (!r.ok) throw new Error(`Kamino API HTTP ${r.status}`);
  return parseKaminoObligations(wallet, await r.json());
}
