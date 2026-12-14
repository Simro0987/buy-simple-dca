#!/usr/bin/env node
// Phase 10 — public fundamentals for the Analýza tab (Buffett/Munger checklist, last-quarter trend, crypto metrics).
// Run by .github/workflows/sec-fundamentals.yml (existing schedules, unchanged). Public data only, no portfolio data.
//  · US stocks: SEC EDGAR XBRL companyfacts — free cash flow (operating cash flow − capex, TTM), total debt,
//    equity, annual ROE series, annual gross margin series, last quarter revenue vs the same quarter a year ago.
//  · Non-US / ETF underlyings: Yahoo quoteSummary (financialData, defaultKeyStatistics) — free cash flow, debt, ROE,
//    gross margin, quarterly revenue growth.
//  · Crypto: DefiLlama fees / revenue (30D vs previous 30D), TVL; CoinGecko markets (market cap, FDV, volume).
// Only reported numbers are stored; anything missing stays null (shown as "n/a" in the app).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const SEC_UA = process.env.SEC_USER_AGENT?.trim() || 'BuySimpleDCA bot@example.com';
const UA = 'Mozilla/5.0';
const OUT = 'public/data/analysis-fundamentals.json';
const DAY = 86400000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

async function getJson(url, headers = {}) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } }).catch(() => null);
    if (r?.ok) return await r.json().catch(() => null);
    if (r && r.status !== 429 && r.status < 500) return null;
    await sleep(1500 * (i + 1));
  }
  return null;
}

// ── SEC helpers ──────────────────────────────────────────────────────────────────────────────────────────
function durations(entries) {
  const byKey = new Map();
  for (const e of entries ?? []) {
    if (!e.start || !e.end || !/^10-[KQ]/.test(e.form ?? '')) continue;
    const k = `${e.start}|${e.end}`;
    const prev = byKey.get(k);
    if (!prev || (e.filed ?? '') > (prev.filed ?? '')) byKey.set(k, e);
  }
  return [...byKey.values()].map((e) => ({ ...e, dur: days(e.start, e.end) }));
}
function ttm(entries) {
  const d = durations(entries);
  const annual = d.filter((e) => e.dur >= 350 && e.dur <= 380).sort((a, b) => a.end.localeCompare(b.end));
  const A = annual.at(-1);
  if (!A) return null;
  const ytd = d.filter((e) => e.dur < 350 && Math.abs(days(A.end, e.start) - 1) <= 10).sort((a, b) => a.end.localeCompare(b.end)).at(-1);
  if (!ytd) return { value: A.val, end: A.end };
  const prev = d.find((e) => Math.abs(e.dur - ytd.dur) <= 10 && Math.abs(days(e.end, ytd.end) - 365) <= 10);
  if (!prev) return { value: A.val, end: A.end };
  return { value: A.val + ytd.val - prev.val, end: ytd.end };
}
function annualSeries(entries) {
  return durations(entries).filter((e) => e.dur >= 350 && e.dur <= 380).sort((a, b) => a.end.localeCompare(b.end));
}
function instants(entries) {
  const m = new Map();
  for (const e of entries ?? []) {
    if (e.start || !e.end || !/^10-[KQ]/.test(e.form ?? '')) continue;
    const prev = m.get(e.end);
    if (!prev || (e.filed ?? '') > (prev.filed ?? '')) m.set(e.end, e);
  }
  return [...m.values()].sort((a, b) => a.end.localeCompare(b.end));
}
const first = (...xs) => xs.find((x) => Array.isArray(x) && x.length) ?? null;
const maxEnd = (xs) => (Array.isArray(xs) && xs.length ? xs.map((e) => e.end ?? '').sort().at(-1) : '');
/** Concept with the most recent filed period (issuers switch XBRL tags, e.g. NVDA / GOOGL revenue). */
const freshest = (...xs) => xs.filter((x) => Array.isArray(x) && x.length).sort((a, b) => maxEnd(b).localeCompare(maxEnd(a)))[0] ?? null;
const gaap = (f, c, unit = 'USD') => f?.facts?.['us-gaap']?.[c]?.units?.[unit];

/** Single-quarter values from filed durations (quarter ≈ 80–100 days; longer YTD periods differenced). */
function quarterly(entries) {
  const d = durations(entries).sort((a, b) => a.end.localeCompare(b.end) || a.dur - b.dur);
  const out = new Map();
  for (const e of d) {
    if (e.dur >= 80 && e.dur <= 100) out.set(e.end, { end: e.end, val: e.val });
  }
  // Q4 = fiscal year − 9M YTD
  for (const a of d.filter((e) => e.dur >= 350 && e.dur <= 380)) {
    if (out.has(a.end)) continue;
    const ytd9 = d.find((e) => e.start === a.start && e.dur >= 260 && e.dur <= 285);
    if (ytd9) out.set(a.end, { end: a.end, val: a.val - ytd9.val });
  }
  return [...out.values()].sort((a, b) => a.end.localeCompare(b.end));
}

function secMetrics(f) {
  const ocf = ttm(first(gaap(f, 'NetCashProvidedByUsedInOperatingActivities'), gaap(f, 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations')));
  const capex = ttm(first(gaap(f, 'PaymentsToAcquirePropertyPlantAndEquipment'), gaap(f, 'PaymentsToAcquireProductiveAssets')));
  const fcf = ocf ? ocf.value - (capex?.value ?? 0) : null;
  const debtLong = instants(first(gaap(f, 'LongTermDebt'), gaap(f, 'LongTermDebtNoncurrent'), gaap(f, 'LongTermNotesPayable'))).at(-1) ?? null;
  const debtCur = instants(first(gaap(f, 'LongTermDebtCurrent'), gaap(f, 'DebtCurrent'), gaap(f, 'ShortTermBorrowings'))) ?? [];
  const debtCurLast = debtCur.filter((e) => !debtLong || Math.abs(days(e.end, debtLong.end)) <= 5).at(-1) ?? null;
  const totalDebt = debtLong || debtCurLast ? (debtLong?.val ?? 0) + (debtCurLast?.val ?? 0) : null;
  const eqSeries = instants(first(gaap(f, 'StockholdersEquity'), gaap(f, 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest')));
  const equity = eqSeries.at(-1) ?? null;
  const niAnnual = annualSeries(gaap(f, 'NetIncomeLoss'));
  const roeSeries = niAnnual
    .map((n) => {
      const eq = eqSeries.filter((e) => Math.abs(days(e.end, n.end)) <= 5).at(-1);
      return eq && eq.val > 0 ? { year: n.end.slice(0, 4), end: n.end, pct: r2((n.val / eq.val) * 100) } : null;
    })
    .filter(Boolean)
    .slice(-6);
  const revAnnual = annualSeries(freshest(gaap(f, 'RevenueFromContractWithCustomerExcludingAssessedTax'), gaap(f, 'Revenues'), gaap(f, 'RevenueFromContractWithCustomerIncludingAssessedTax'), gaap(f, 'SalesRevenueNet')));
  const gpAnnual = annualSeries(gaap(f, 'GrossProfit'));
  const grossMarginSeries = revAnnual
    .map((rv) => {
      let gp = gpAnnual.find((g) => g.end === rv.end)?.val ?? null;
      if (gp === null) {
        const cogs = annualSeries(first(gaap(f, 'CostOfRevenue'), gaap(f, 'CostOfGoodsAndServicesSold'), gaap(f, 'CostOfGoodsSold'))).find((c) => c.end === rv.end);
        if (cogs) gp = rv.val - cogs.val;
      }
      return gp !== null && rv.val > 0 ? { year: rv.end.slice(0, 4), end: rv.end, pct: r2((gp / rv.val) * 100) } : null;
    })
    .filter(Boolean)
    .slice(-6);
  const q = quarterly(freshest(gaap(f, 'RevenueFromContractWithCustomerExcludingAssessedTax'), gaap(f, 'Revenues'), gaap(f, 'RevenueFromContractWithCustomerIncludingAssessedTax'), gaap(f, 'SalesRevenueNet')));
  const lastQ = q.at(-1) ?? null;
  const yoyQ = lastQ ? q.find((x) => Math.abs(days(x.end, lastQ.end) - 365) <= 12) : null;
  const niQ = quarterly(gaap(f, 'NetIncomeLoss'));
  const lastNiQ = niQ.at(-1) ?? null;
  const yoyNiQ = lastNiQ ? niQ.find((x) => Math.abs(days(x.end, lastNiQ.end) - 365) <= 12) : null;
  return {
    source: 'SEC EDGAR XBRL companyfacts (10-K/10-Q)',
    asOf: ocf?.end ?? equity?.end ?? null,
    fcfTtmUsd: fcf,
    operatingCashFlowTtmUsd: ocf?.value ?? null,
    capexTtmUsd: capex?.value ?? null,
    totalDebtUsd: totalDebt,
    equityUsd: equity?.val ?? null,
    debtToEquity: totalDebt !== null && equity && equity.val > 0 ? r2(totalDebt / equity.val) : null,
    roeSeries,
    grossMarginSeries,
    lastQuarter: lastQ
      ? {
          end: lastQ.end,
          revenueUsd: lastQ.val,
          revenueYoYPct: yoyQ && yoyQ.val > 0 ? r2(((lastQ.val - yoyQ.val) / yoyQ.val) * 100) : null,
          netIncomeUsd: lastNiQ?.end === lastQ.end ? lastNiQ.val : null,
          netIncomeYoYPct: lastNiQ?.end === lastQ.end && yoyNiQ && yoyNiQ.val > 0 ? r2(((lastNiQ.val - yoyNiQ.val) / yoyNiQ.val) * 100) : null,
        }
      : null,
  };
}

// ── Yahoo (non-US) ───────────────────────────────────────────────────────────────────────────────────────
let cookie = '';
let crumb = '';
async function yahooInit() {
  const r = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' }).catch(() => null);
  cookie = (r?.headers?.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const c = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } }).catch(() => null);
  crumb = c && c.ok ? (await c.text()).trim() : '';
}
const raw = (v) => (typeof v === 'number' ? v : typeof v?.raw === 'number' ? v.raw : null);
async function yahooMetrics(sym) {
  const j = await getJson(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=financialData,defaultKeyStatistics&crumb=${encodeURIComponent(crumb)}`, { Cookie: cookie });
  const r = j?.quoteSummary?.result?.[0];
  if (!r) return null;
  const fd = r.financialData ?? {};
  const ks = r.defaultKeyStatistics ?? {};
  const debt = raw(fd.totalDebt);
  const de = raw(fd.debtToEquity); // Yahoo reports % (e.g. 145.2)
  return {
    source: 'Yahoo Finance quoteSummary',
    asOf: new Date().toISOString().slice(0, 10),
    fcfTtmUsd: raw(fd.freeCashflow),
    operatingCashFlowTtmUsd: raw(fd.operatingCashflow),
    capexTtmUsd: null,
    totalDebtUsd: debt,
    equityUsd: null,
    debtToEquity: de !== null ? r2(de / 100) : null,
    roeSeries: raw(fd.returnOnEquity) !== null ? [{ year: 'TTM', end: null, pct: r2(raw(fd.returnOnEquity) * 100) }] : [],
    grossMarginSeries: raw(fd.grossMargins) !== null ? [{ year: 'TTM', end: null, pct: r2(raw(fd.grossMargins) * 100) }] : [],
    lastQuarter: raw(fd.revenueGrowth) !== null || raw(ks.earningsQuarterlyGrowth) !== null ? { end: null, revenueUsd: null, revenueYoYPct: raw(fd.revenueGrowth) !== null ? r2(raw(fd.revenueGrowth) * 100) : null, netIncomeUsd: null, netIncomeYoYPct: raw(ks.earningsQuarterlyGrowth) !== null ? r2(raw(ks.earningsQuarterlyGrowth) * 100) : null } : null,
  };
}

// ── crypto ───────────────────────────────────────────────────────────────────────────────────────────────
const CRYPTO = [
  { symbol: 'BTC', llama: null, gecko: 'bitcoin' },
  { symbol: 'ETH', llama: 'ethereum', gecko: 'ethereum' },
  { symbol: 'SOL', llama: 'solana', gecko: 'solana' },
  { symbol: 'AAVE', llama: 'aave', gecko: 'aave' },
  { symbol: 'LINK', llama: null, gecko: 'chainlink' },
  { symbol: 'UNI', llama: 'uniswap', gecko: 'uniswap' },
  { symbol: 'HYPE', llama: 'hyperliquid', gecko: 'hyperliquid' },
  { symbol: 'PENDLE', llama: 'pendle', gecko: 'pendle' },
  { symbol: 'RENDER', llama: null, gecko: 'render-token' },
  { symbol: 'NEAR', llama: 'near', gecko: 'near' },
  { symbol: 'JitoSOL', llama: 'jito', gecko: 'jito-staked-sol' },
  { symbol: 'wstETH', llama: 'lido', gecko: 'wrapped-steth' },
];
const sum = (chart, from, to) => (chart ?? []).slice(from, to).reduce((s, x) => s + (Number(x[1]) || 0), 0);
async function llamaFees(slug, type) {
  const j = await getJson(`https://api.llama.fi/summary/fees/${slug}?dataType=${type}`);
  const chart = j?.totalDataChart;
  if (!Array.isArray(chart) || chart.length < 60) return { d30: j?.total30d ?? null, prev30: null, asOf: chart?.length ? new Date(chart.at(-1)[0] * 1000).toISOString().slice(0, 10) : null };
  return { d30: r2(sum(chart, -30)), prev30: r2(sum(chart, -60, -30)), asOf: new Date(chart.at(-1)[0] * 1000).toISOString().slice(0, 10) };
}

async function main() {
  const universe = existsSync('public/data/rwa-universe.json') ? JSON.parse(readFileSync('public/data/rwa-universe.json', 'utf8')).tokens ?? [] : [];
  const sec = existsSync('public/fundamentals/xstocks.json') ? JSON.parse(readFileSync('public/fundamentals/xstocks.json', 'utf8')) : { tickers: {} };
  const stocks = {};
  await yahooInit();
  for (const t of universe) {
    const und = t.underlying;
    try {
      if (t.assetClass === 'TOKENIZED_STOCK' && t.region === 'US' && sec.tickers?.[und]?.cik) {
        const f = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${sec.tickers[und].cik}.json`, { 'User-Agent': SEC_UA });
        if (f) stocks[t.symbol] = { underlying: und, ...secMetrics(f) };
        await sleep(300);
      } else if (t.yahoo && crumb) {
        const m = await yahooMetrics(t.yahoo);
        if (m) stocks[t.symbol] = { underlying: und, ...m };
        await sleep(400);
      }
    } catch (e) {
      console.error(t.symbol, String(e));
    }
  }
  const gecko = await getJson(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${CRYPTO.map((c) => c.gecko).join(',')}&price_change_percentage=30d`);
  const gmap = new Map((Array.isArray(gecko) ? gecko : []).map((g) => [g.id, g]));
  const crypto = {};
  for (const c of CRYPTO) {
    const g = gmap.get(c.gecko) ?? null;
    let fees = null;
    let rev = null;
    let tvl = null;
    if (c.llama) {
      fees = await llamaFees(c.llama, 'dailyFees');
      rev = await llamaFees(c.llama, 'dailyRevenue');
      const t = await getJson(`https://api.llama.fi/tvl/${c.llama}`);
      tvl = typeof t === 'number' && t > 0 ? t : null;
      await sleep(300);
    }
    crypto[c.symbol] = {
      coingeckoId: c.gecko,
      llamaSlug: c.llama,
      marketCapUsd: g?.market_cap ?? null,
      fdvUsd: g?.fully_diluted_valuation ?? null,
      volume24hUsd: g?.total_volume ?? null,
      change30dPct: r2(g?.price_change_percentage_30d_in_currency ?? null),
      geckoUpdatedAt: g?.last_updated ?? null,
      fees30dUsd: fees?.d30 ?? null,
      feesPrev30dUsd: fees?.prev30 ?? null,
      revenue30dUsd: rev?.d30 ?? null,
      revenuePrev30dUsd: rev?.prev30 ?? null,
      tvlUsd: tvl,
      llamaAsOf: fees?.asOf ?? rev?.asOf ?? null,
    };
  }
  const out = { source: 'SEC EDGAR XBRL · Yahoo quoteSummary · DefiLlama fees/revenue/TVL · CoinGecko markets', generatedAt: new Date().toISOString(), stocks, crypto };
  if (Object.keys(stocks).length === 0 && gmap.size === 0) {
    console.error('analysis fundamentals: nothing fetched — keeping last file');
    return;
  }
  const strip = (o) => JSON.stringify({ ...o, generatedAt: undefined });
  if (existsSync(OUT)) {
    try {
      if (strip(JSON.parse(readFileSync(OUT, 'utf8'))) === strip(out)) return console.log('unchanged', OUT);
    } catch {
      /* rewrite */
    }
  }
  mkdirSync('public/data', { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log('wrote', OUT, Object.keys(stocks).length, 'stocks', Object.keys(crypto).length, 'crypto');
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
