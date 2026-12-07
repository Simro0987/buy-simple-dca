#!/usr/bin/env node
// Phase 7 — real P/E inputs for xStocks from SEC EDGAR XBRL "companyfacts" (free, no API key).
// Writes public/fundamentals/xstocks.json. Run by .github/workflows/sec-fundamentals.yml (weekly) or by hand.
// Only filed numbers are used (10-K / 10-Q); nothing is estimated. Price-dependent ratios (P/E, MoS) are
// computed in the app from the live xStock price.
import { writeFileSync, mkdirSync } from 'node:fs';

// SEC Central Index Keys (static issuer identifiers, like token mints — not market data)
const CIK = { AAPL: 320193, MSFT: 789019, TSLA: 1318605, GOOGL: 1652044, AMZN: 1018724, NVDA: 1045810, META: 1326801 };
const TICKERS = Object.keys(CIK);
const UA = process.env.SEC_USER_AGENT?.trim() || 'BuySimpleDCA bot@example.com';
const DAY = 86400000;

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
}

const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;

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

/** TTM = last fiscal year + current YTD − prior-year YTD (standard, filed values only). */
export function ttm(entries) {
  const d = durations(entries);
  const annual = d.filter((e) => e.dur >= 350 && e.dur <= 380).sort((a, b) => a.end.localeCompare(b.end));
  const A = annual.at(-1);
  if (!A) return null;
  const ytd = d
    .filter((e) => e.dur < 350 && Math.abs(days(A.end, e.start) - 1) <= 10)
    .sort((a, b) => a.end.localeCompare(b.end))
    .at(-1);
  if (!ytd) return { value: A.val, end: A.end, annual };
  const prev = d.find((e) => Math.abs(e.dur - ytd.dur) <= 10 && Math.abs(days(e.end, ytd.end) - 365) <= 10);
  if (!prev) return { value: A.val, end: A.end, annual };
  return { value: A.val + ytd.val - prev.val, end: ytd.end, annual };
}

function latestInstant(entries) {
  const xs = (entries ?? []).filter((e) => !e.start && e.end && /^10-[KQ]/.test(e.form ?? '')).sort((a, b) => a.end.localeCompare(b.end));
  return xs.at(-1) ?? null;
}

function sharesOutstanding(facts) {
  const xs = facts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares ?? [];
  if (!xs.length) return null;
  const lastEnd = xs.map((e) => e.end).sort().at(-1);
  const lastFiled = xs.filter((e) => e.end === lastEnd).map((e) => e.filed).sort().at(-1);
  // multi-class issuers (GOOGL) report one row per class at the same date → sum them
  return xs.filter((e) => e.end === lastEnd && e.filed === lastFiled).reduce((s, e) => s + e.val, 0);
}

const g = (facts, concept, unit) => facts?.facts?.['us-gaap']?.[concept]?.units?.[unit];

async function main() {
  const cik = Object.fromEntries(Object.entries(CIK).map(([t, c]) => [t, String(c).padStart(10, '0')]));
  const out = {};
  for (const t of TICKERS) {
    try {
      if (!cik[t]) throw new Error('CIK not found');
      const f = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik[t]}.json`);
      const eps = ttm(g(f, 'EarningsPerShareDiluted', 'USD/shares') ?? g(f, 'EarningsPerShareBasic', 'USD/shares'));
      const ni = ttm(g(f, 'NetIncomeLoss', 'USD'));
      const eq = latestInstant(g(f, 'StockholdersEquity', 'USD') ?? g(f, 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 'USD'));
      const shares = sharesOutstanding(f);
      // 5Y EPS CAGR from filed annual EPS (Graham g); null when either end is ≤ 0
      const ann = eps?.annual ?? [];
      const last = ann.at(-1), first = ann.find((e) => Math.abs(days(e.end, last?.end ?? e.end) - 5 * 365) <= 20);
      const growth = last && first && last.val > 0 && first.val > 0 ? (Math.pow(last.val / first.val, 1 / 5) - 1) * 100 : null;
      out[t] = {
        cik: cik[t],
        epsTtm: eps ? Number(eps.value.toFixed(4)) : null,
        epsPeriodEnd: eps?.end ?? null,
        netIncomeTtmUsd: ni?.value ?? null,
        equityUsd: eq?.val ?? null,
        equityAsOf: eq?.end ?? null,
        sharesOutstanding: shares,
        roePct: ni && eq && eq.val > 0 ? Number(((ni.value / eq.val) * 100).toFixed(2)) : null,
        bookValuePerShare: eq && shares ? Number((eq.val / shares).toFixed(4)) : null,
        epsGrowth5yPct: growth === null ? null : Number(growth.toFixed(2)),
      };
      console.log(t, out[t]);
    } catch (e) {
      console.error(t, String(e));
    }
    await new Promise((r) => setTimeout(r, 300)); // SEC fair-access: < 10 req/s
  }
  if (Object.keys(out).length === 0) throw new Error('no fundamentals fetched');
  mkdirSync('public/fundamentals', { recursive: true });
  writeFileSync(
    'public/fundamentals/xstocks.json',
    JSON.stringify({ source: 'SEC EDGAR XBRL companyfacts (10-K/10-Q)', generatedAt: new Date().toISOString(), tickers: out }, null, 2) + '\n',
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
