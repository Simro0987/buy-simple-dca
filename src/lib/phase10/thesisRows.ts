// Phase 10 — builds semafor inputs per held position from existing engine data (WACB, RWA watch kupuj pod / MoS, fundamentals).
import type { Advisor } from '@/components/phase1/usePhase1';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { evaluateSemafor, type SemaforResult } from './semafor';
import type { AnalysisFile } from './analysis';
import type { PegPrices } from '@/hooks/usePhase10Data';
import { depegGuard } from './autopilot';

export interface ThesisRow {
  symbol: string;
  quantity: number;
  priceUsd: number | null;
  wacbUsd: number | null;
  semafor: SemaforResult;
}

export function buildThesisRows(advisor: Advisor, p8: ReturnType<typeof usePhase8>, analysis: AnalysisFile | null, peg: PegPrices | null, prevSusds: number | null): ThesisRow[] {
  const watch = new Map(p8.rwaWatch.map((r) => [r.symbol, r]));
  const depeg = peg ? depegGuard({ usdcUsd: peg.usdcUsd, usdsUsd: peg.usdsUsd, susdsUsd: peg.susdsUsd, susdsPrevUsd: prevSusds }).depeg : false;
  const rows: ThesisRow[] = [];
  for (const h of advisor.portfolio.dcaHoldings) {
    if (!(h.quantity > 0)) continue;
    const sym = h.asset.symbol as string;
    const w = watch.get(sym);
    const f = analysis?.stocks?.[sym];
    const c = analysis?.crypto?.[sym];
    const feeMom = c?.fees30dUsd && c?.feesPrev30dUsd && c.feesPrev30dUsd > 0 ? ((c.fees30dUsd - c.feesPrev30dUsd) / c.feesPrev30dUsd) * 100 : null;
    rows.push({
      symbol: sym,
      quantity: h.quantity,
      priceUsd: h.priceUsd ?? null,
      wacbUsd: h.avgCostUsd ?? null,
      semafor: evaluateSemafor({
        symbol: sym,
        priceUsd: h.priceUsd ?? null,
        wacbUsd: h.avgCostUsd ?? null,
        entryPriceUsd: w?.entryPriceUsd ?? null,
        mosPct: w?.mosPct ?? null,
        sBtc: advisor.cycle.sBtc,
        revenueYoYPct: f?.lastQuarter?.revenueYoYPct ?? null,
        fcfTtmUsd: f?.fcfTtmUsd ?? null,
        roePct: f?.roeSeries?.at(-1)?.pct ?? null,
        feeMomentumPct: feeMom,
      }),
    });
  }
  for (const v of advisor.vault.holdings) {
    if (!(v.quantity > 0)) continue;
    rows.push({
      symbol: v.symbol,
      quantity: v.quantity,
      priceUsd: v.priceUsd ?? null,
      wacbUsd: null,
      semafor: evaluateSemafor({ symbol: v.symbol, priceUsd: v.priceUsd ?? null, wacbUsd: null, sBtc: advisor.cycle.sBtc, depeg: (v.symbol === 'sUSDS') && depeg }),
    });
  }
  return rows;
}
