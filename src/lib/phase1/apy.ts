// Phase 1 — live APY tags per asset from DefiLlama Yields (no hardcoded estimates).

export interface LlamaYieldRow {
  project?: string;
  chain?: string;
  symbol?: string;
  apy?: number | null;
  tvlUsd?: number | null;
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
