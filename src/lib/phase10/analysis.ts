// Phase 10 — Analýza: Buffett/Munger checklist for stocks/RWA and crypto fundamentals.
// Every number carries its source + date; missing data → null (displayed "n/a"). Pluses / risks are rule-based
// from the reported numbers only. "Moat" is only a proxy from measurable stability (ROE / gross margin over years).

export interface SeriesPoint {
  year: string;
  end: string | null;
  pct: number;
}
export interface StockFundamentals {
  underlying: string;
  source: string;
  asOf: string | null;
  fcfTtmUsd: number | null;
  operatingCashFlowTtmUsd: number | null;
  capexTtmUsd: number | null;
  totalDebtUsd: number | null;
  equityUsd: number | null;
  debtToEquity: number | null;
  roeSeries: SeriesPoint[];
  grossMarginSeries: SeriesPoint[];
  lastQuarter: { end: string | null; revenueUsd: number | null; revenueYoYPct: number | null; netIncomeUsd: number | null; netIncomeYoYPct: number | null } | null;
}
export interface CryptoFundamentals {
  coingeckoId: string;
  llamaSlug: string | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  volume24hUsd: number | null;
  change30dPct: number | null;
  geckoUpdatedAt: string | null;
  fees30dUsd: number | null;
  feesPrev30dUsd: number | null;
  revenue30dUsd: number | null;
  revenuePrev30dUsd: number | null;
  tvlUsd: number | null;
  llamaAsOf: string | null;
}
export interface AnalysisFile {
  source: string;
  generatedAt: string;
  stocks: Record<string, StockFundamentals>;
  crypto: Record<string, CryptoFundamentals>;
}

export type Check = 'OK' | 'WARN' | 'BAD' | 'NA';
export interface ChecklistItem {
  key: 'moat' | 'fcf' | 'debt' | 'mos';
  labelSk: string;
  status: Check;
  valueSk: string;
  detailSk: string;
  sourceSk: string;
}

const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : `${x >= 0 ? '' : ''}${x.toFixed(d)} %`);
export const fmtBig = (x: number | null | undefined) => {
  if (x === null || x === undefined || !Number.isFinite(x)) return 'n/a';
  const a = Math.abs(x);
  if (a >= 1e12) return `$${(x / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(x / 1e3).toFixed(1)}k`;
  return `$${x.toFixed(2)}`;
};

export function srcLabel(source: string | null | undefined, date: string | null | undefined): string {
  if (!source) return 'zdroj n/a';
  return `${source} · ${date ? date.slice(0, 10) : 'dátum n/a'}`;
}

/** Moat proxy: ≥ 4 annual points, average ROE ≥ 15 % and no year below 10 %; or gross margin avg ≥ 40 % with range ≤ 10 pp. */
export function moatProxy(f: StockFundamentals | null | undefined): { status: Check; valueSk: string; detailSk: string } {
  if (!f) return { status: 'NA', valueSk: 'n/a', detailSk: 'Bez dát.' };
  const roe = f.roeSeries ?? [];
  const gm = f.grossMarginSeries ?? [];
  const parts: string[] = [];
  let roeOk: boolean | null = null;
  let gmOk: boolean | null = null;
  if (roe.length >= 4) {
    const avg = roe.reduce((s, x) => s + x.pct, 0) / roe.length;
    const min = Math.min(...roe.map((x) => x.pct));
    roeOk = avg >= 15 && min >= 10;
    parts.push(`ROE ${roe.length} r. priemer ${avg.toFixed(1)} %, min ${min.toFixed(1)} %`);
  } else if (roe.length > 0) {
    parts.push(`ROE len ${roe.length} bod(y): ${roe.map((x) => `${x.pct.toFixed(1)} %`).join(', ')}`);
  }
  if (gm.length >= 4) {
    const avg = gm.reduce((s, x) => s + x.pct, 0) / gm.length;
    const range = Math.max(...gm.map((x) => x.pct)) - Math.min(...gm.map((x) => x.pct));
    gmOk = avg >= 40 && range <= 10;
    parts.push(`hrubá marža priemer ${avg.toFixed(1)} %, rozpätie ${range.toFixed(1)} pp`);
  } else if (gm.length > 0) {
    parts.push(`hrubá marža ${gm.map((x) => `${x.pct.toFixed(1)} %`).join(', ')}`);
  }
  if (roeOk === null && gmOk === null) {
    if (roe.length === 0 && gm.length === 0) return { status: 'NA', valueSk: 'n/a', detailSk: 'Bez dát o ROE / marži.' };
    const last = roe.at(-1)?.pct ?? null;
    return { status: last !== null && last >= 15 ? 'WARN' : 'NA', valueSk: 'proxy nedostupné (málo rokov)', detailSk: parts.join(' · ') };
  }
  const ok = roeOk === true || gmOk === true;
  return { status: ok ? 'OK' : roeOk === false && gmOk !== true ? 'WARN' : 'WARN', valueSk: ok ? 'proxy: stabilná vysoká ziskovosť' : 'proxy: slabšia / nestabilná', detailSk: parts.join(' · ') };
}

export interface StockAnalysisInput {
  symbol: string;
  f: StockFundamentals | null | undefined;
  mosPct: number | null;
  entryPriceUsd: number | null;
  priceUsd: number | null;
  valuationSourceSk: string;
}

export interface StockAnalysis {
  symbol: string;
  checklist: ChecklistItem[];
  plusesSk: string[];
  risksSk: string[];
  quarterSk: string;
  quarterSourceSk: string;
}

export function analyzeStock(i: StockAnalysisInput): StockAnalysis {
  const f = i.f ?? null;
  const src = f ? srcLabel(f.source, f.asOf) : 'zdroj n/a';
  const moat = moatProxy(f);
  const fcf = f?.fcfTtmUsd ?? null;
  const de = f?.debtToEquity ?? null;
  const checklist: ChecklistItem[] = [
    { key: 'moat', labelSk: 'Ekonomický moat (proxy)', status: moat.status, valueSk: moat.valueSk, detailSk: moat.detailSk, sourceSk: src },
    {
      key: 'fcf',
      labelSk: 'Voľný cash flow / Cash Cow',
      status: fcf === null ? 'NA' : fcf > 0 ? 'OK' : 'BAD',
      valueSk: fcf === null ? 'n/a' : `${fmtBig(fcf)} TTM`,
      detailSk: fcf === null ? 'FCF nedostupné.' : fcf > 0 ? 'Kladný FCF za posledných 12 mesiacov.' : 'Záporný FCF za posledných 12 mesiacov.',
      sourceSk: src,
    },
    {
      key: 'debt',
      labelSk: 'Úroveň dlhu (Debt/Equity)',
      status: de === null ? 'NA' : de <= 0.5 ? 'OK' : de <= 1.5 ? 'WARN' : 'BAD',
      valueSk: de === null ? 'n/a' : `${de.toFixed(2)}×`,
      detailSk: de === null ? 'Dlh nedostupný.' : `Celkový dlh ${fmtBig(f?.totalDebtUsd)}${f?.equityUsd ? ` · vlastné imanie ${fmtBig(f.equityUsd)}` : ''}.`,
      sourceSk: src,
    },
    {
      key: 'mos',
      labelSk: 'MoS a kupuj pod',
      status: i.mosPct === null ? 'NA' : i.priceUsd && i.entryPriceUsd && i.priceUsd <= i.entryPriceUsd ? 'OK' : i.mosPct > 0 ? 'WARN' : 'BAD',
      valueSk: i.mosPct === null ? 'n/a' : `MoS ${i.mosPct >= 0 ? '+' : ''}${i.mosPct.toFixed(0)} %`,
      detailSk: `Cena ${i.priceUsd ? `$${i.priceUsd.toFixed(2)}` : 'n/a'} · kupuj pod ${i.entryPriceUsd ? `$${i.entryPriceUsd.toFixed(2)}` : 'n/a'}.`,
      sourceSk: i.valuationSourceSk,
    },
  ];
  const pluses: string[] = [];
  const risks: string[] = [];
  if (moat.status === 'OK') pluses.push(`Moat proxy: ${moat.detailSk}.`);
  if (fcf !== null && fcf > 0) pluses.push(`Kladný FCF ${fmtBig(fcf)}.`);
  if (fcf !== null && fcf <= 0) risks.push(`Záporný FCF ${fmtBig(fcf)}.`);
  if (de !== null && de <= 0.5) pluses.push(`Nízky dlh (D/E ${de.toFixed(2)}×).`);
  if (de !== null && de > 1.5) risks.push(`Vysoký dlh (D/E ${de.toFixed(2)}×).`);
  if (i.priceUsd && i.entryPriceUsd && i.priceUsd <= i.entryPriceUsd) pluses.push('Cena ≤ kupuj pod (v nákupnej zóne).');
  if (i.mosPct !== null && i.mosPct < 0) risks.push(`Záporná MoS ${i.mosPct.toFixed(0)} % (nad Grahamovou hodnotou).`);
  const q = f?.lastQuarter ?? null;
  if (q?.revenueYoYPct !== null && q?.revenueYoYPct !== undefined) {
    if (q.revenueYoYPct >= 10) pluses.push(`Tržby za posledný kvartál +${q.revenueYoYPct.toFixed(1)} % r/r.`);
    if (q.revenueYoYPct < 0) risks.push(`Tržby za posledný kvartál ${q.revenueYoYPct.toFixed(1)} % r/r.`);
  }
  if (q?.netIncomeYoYPct !== null && q?.netIncomeYoYPct !== undefined && q.netIncomeYoYPct <= -20) risks.push(`Čistý zisk za posledný kvartál ${q.netIncomeYoYPct.toFixed(1)} % r/r.`);
  const roe = f?.roeSeries?.at(-1)?.pct ?? null;
  if (roe !== null && roe < 0) risks.push(`Záporné ROE ${roe.toFixed(1)} %.`);
  const quarterSk = q
    ? `Tržby ${fmtBig(q.revenueUsd)} (${q.revenueYoYPct === null ? 'r/r n/a' : `${q.revenueYoYPct >= 0 ? '+' : ''}${q.revenueYoYPct.toFixed(1)} % r/r`}) · čistý zisk ${fmtBig(q.netIncomeUsd)} (${q.netIncomeYoYPct === null ? 'r/r n/a' : `${q.netIncomeYoYPct >= 0 ? '+' : ''}${q.netIncomeYoYPct.toFixed(1)} % r/r`})`
    : 'n/a';
  return { symbol: i.symbol, checklist, plusesSk: pluses, risksSk: risks, quarterSk, quarterSourceSk: f ? srcLabel(f.source, q?.end ?? f.asOf) : 'zdroj n/a' };
}

export interface CryptoMetric {
  key: string;
  labelSk: string;
  value: number | null;
  valueSk: string;
  sourceSk: string;
}
export interface CryptoAnalysis {
  symbol: string;
  metrics: CryptoMetric[];
  plusesSk: string[];
  risksSk: string[];
}

export function analyzeCrypto(symbol: string, c: CryptoFundamentals | null | undefined, fileDate: string | null): CryptoAnalysis {
  const llamaSrc = srcLabel('DefiLlama', c?.llamaAsOf ?? fileDate);
  const geckoSrc = srcLabel('CoinGecko', c?.geckoUpdatedAt ?? fileDate);
  const feeMom = c?.fees30dUsd && c?.feesPrev30dUsd && c.feesPrev30dUsd > 0 ? ((c.fees30dUsd - c.feesPrev30dUsd) / c.feesPrev30dUsd) * 100 : null;
  const mcapTvl = c?.marketCapUsd && c?.tvlUsd && c.tvlUsd > 0 ? c.marketCapUsd / c.tvlUsd : null;
  const floatFdv = c?.marketCapUsd && c?.fdvUsd && c.fdvUsd > 0 ? c.marketCapUsd / c.fdvUsd : null;
  const volMcap = c?.volume24hUsd && c?.marketCapUsd && c.marketCapUsd > 0 ? (c.volume24hUsd / c.marketCapUsd) * 100 : null;
  const metrics: CryptoMetric[] = [
    { key: 'feeMom', labelSk: 'Fee momentum (30D vs predch. 30D)', value: feeMom, valueSk: pct(feeMom), sourceSk: llamaSrc },
    { key: 'rev', labelSk: 'Príjmy protokolu 30D', value: c?.revenue30dUsd ?? null, valueSk: fmtBig(c?.revenue30dUsd), sourceSk: llamaSrc },
    { key: 'mcapTvl', labelSk: 'MCap / TVL', value: mcapTvl, valueSk: mcapTvl === null ? 'n/a' : `${mcapTvl.toFixed(2)}×`, sourceSk: `${geckoSrc} / DefiLlama` },
    { key: 'float', labelSk: 'Float MCap / FDV', value: floatFdv, valueSk: floatFdv === null ? 'n/a' : `${(floatFdv * 100).toFixed(1)} %`, sourceSk: geckoSrc },
    { key: 'liq', labelSk: 'Likvidita: objem 24h / MCap', value: volMcap, valueSk: volMcap === null ? 'n/a' : `${volMcap.toFixed(2)} %`, sourceSk: geckoSrc },
  ];
  const pluses: string[] = [];
  const risks: string[] = [];
  if (feeMom !== null && feeMom >= 20) pluses.push(`Poplatky rastú ${feeMom.toFixed(1)} % (30D).`);
  if (feeMom !== null && feeMom <= -20) risks.push(`Poplatky klesajú ${feeMom.toFixed(1)} % (30D).`);
  if (c?.revenue30dUsd !== null && c?.revenue30dUsd !== undefined && c.revenue30dUsd > 0) pluses.push(`Príjmy protokolu ${fmtBig(c.revenue30dUsd)} za 30D.`);
  if (floatFdv !== null && floatFdv < 0.6) risks.push(`Len ${(floatFdv * 100).toFixed(0)} % ponuky v obehu (MCap/FDV) — riziko odomykania.`);
  if (floatFdv !== null && floatFdv >= 0.9) pluses.push('Takmer celá ponuka v obehu.');
  if (volMcap !== null && volMcap < 1) risks.push(`Nízky obrat ${volMcap.toFixed(2)} % MCap za 24h.`);
  if (mcapTvl !== null && mcapTvl > 10) risks.push(`MCap/TVL ${mcapTvl.toFixed(1)}× — ocenenie vysoko nad TVL.`);
  return { symbol, metrics, plusesSk: pluses, risksSk: risks };
}
