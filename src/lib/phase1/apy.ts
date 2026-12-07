// Phase 1 — live APY tags per asset from DefiLlama Yields (no hardcoded estimates).

export interface LlamaYieldRow {
  project?: string;
  chain?: string;
  symbol?: string;
  apy?: number | null;
  tvlUsd?: number | null;
  pool?: string;
  poolMeta?: string | null;
}

/** Row of DefiLlama /poolsBorrow (paid) or /lendBorrow (free, keyed by pool id). */
export interface LlamaBorrowRow {
  pool?: string;
  project?: string;
  chain?: string;
  symbol?: string;
  poolMeta?: string | null;
  apyBaseBorrow?: number | null;
  apyRewardBorrow?: number | null;
  totalBorrowUsd?: number | null;
}

export interface KaminoBorrowApy {
  borrowApyPct: number;
  marketSk: string;
  source: string;
}

/**
 * Kamino (Solana) USDC borrow APY for the JitoSOL leverage box.
 * Picks the USDC reserve in the Kamino market that holds the most JitoSOL collateral
 * (JitoSOL loop lives there); falls back to the deepest USDC borrow market. Net cost = base − reward.
 * Returns null when no live value exists (caller keeps the last known value; never 0).
 */
export function pickKaminoUsdcBorrowApy(pools: LlamaYieldRow[], borrowRows: LlamaBorrowRow[]): KaminoBorrowApy | null {
  const isKamino = (r: { project?: string; chain?: string }) => (r.project ?? '').startsWith('kamino') && (r.chain ?? '') === 'Solana';
  const meta = new Map<string, LlamaYieldRow>();
  for (const p of pools) if (p.pool) meta.set(p.pool, p);
  const jitoByMarket = new Map<string, number>();
  for (const p of pools) {
    if (isKamino(p) && (p.symbol ?? '').toUpperCase() === 'JITOSOL' && p.poolMeta) {
      jitoByMarket.set(p.poolMeta, (jitoByMarket.get(p.poolMeta) ?? 0) + (p.tvlUsd ?? 0));
    }
  }
  const usdc = borrowRows
    .map((b) => ({ ...meta.get(b.pool ?? ''), ...Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined && v !== null)) } as LlamaBorrowRow & LlamaYieldRow))
    .filter((r) => isKamino(r) && (r.symbol ?? '').toUpperCase() === 'USDC' && typeof r.apyBaseBorrow === 'number' && Number.isFinite(r.apyBaseBorrow) && r.apyBaseBorrow > 0);
  if (usdc.length === 0) return null;
  usdc.sort((a, b) => {
    const ja = jitoByMarket.get(a.poolMeta ?? '') ?? 0;
    const jb = jitoByMarket.get(b.poolMeta ?? '') ?? 0;
    if (jb !== ja) return jb - ja;
    return (b.totalBorrowUsd ?? 0) - (a.totalBorrowUsd ?? 0);
  });
  const best = usdc[0];
  const net = (best.apyBaseBorrow ?? 0) - (best.apyRewardBorrow ?? 0);
  return { borrowApyPct: Math.round(Math.max(0.01, net) * 100) / 100, marketSk: best.poolMeta ?? 'Kamino Lend', source: 'DefiLlama' };
}

export interface ApySpec {
  symbol: string; // AdvisorSymbol
  projects: string[];
  poolSymbols: string[];
  chains?: string[];
  labelSk: string;
}

export const APY_SPECS: readonly ApySpec[] = [
  { symbol: 'wstETH', projects: ['lido'], poolSymbols: ['STETH', 'WSTETH'], labelSk: 'Lido' },
  { symbol: 'SOL', projects: ['jito-liquid-staking', 'jito'], poolSymbols: ['JITOSOL'], labelSk: 'JitoSOL' },
  { symbol: 'sUSDS', projects: ['sky-lending', 'sky'], poolSymbols: ['SUSDS'], labelSk: 'Sky sUSDS' },
  { symbol: 'HYPE', projects: ['kinetiq'], poolSymbols: ['KHYPE'], labelSk: 'Kinetiq' },
  { symbol: 'BTC', projects: ['aave-v3'], poolSymbols: ['WBTC'], chains: ['Arbitrum'], labelSk: 'Aave V3 (supply)' },
  { symbol: 'AAVE', projects: ['aave-v3'], poolSymbols: ['AAVE'], chains: ['Ethereum'], labelSk: 'Aave V3 (supply)' },
  { symbol: 'LINK', projects: ['aave-v3'], poolSymbols: ['LINK'], chains: ['Arbitrum'], labelSk: 'Aave V3 (supply)' },
];

export interface ApyTag {
  apyPct: number;
  labelSk: string;
}

/** Highest-TVL matching pool; ignores non-finite, < 0.01 % or > 100 % outliers. */
export function pickApyTags(rows: readonly LlamaYieldRow[]): Record<string, ApyTag> {
  const out: Record<string, ApyTag & { tvl: number }> = {};
  for (const spec of APY_SPECS) {
    for (const r of rows) {
      const project = String(r.project ?? '').toLowerCase();
      const sym = String(r.symbol ?? '').toUpperCase();
      const apy = Number(r.apy);
      const tvl = Number(r.tvlUsd ?? 0);
      if (!spec.projects.includes(project) || !spec.poolSymbols.includes(sym)) continue;
      if (spec.chains && !spec.chains.includes(String(r.chain ?? ''))) continue;
      if (!Number.isFinite(apy) || apy < 0.01 || apy > 100) continue;
      const prev = out[spec.symbol];
      if (!prev || tvl > prev.tvl) out[spec.symbol] = { apyPct: Math.round(apy * 100) / 100, labelSk: spec.labelSk, tvl };
    }
  }
  const clean: Record<string, ApyTag> = {};
  for (const [k, v] of Object.entries(out)) clean[k] = { apyPct: v.apyPct, labelSk: v.labelSk };
  return clean;
}
