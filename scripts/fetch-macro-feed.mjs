#!/usr/bin/env node
// Phase 9 — public macro feed for the dynamic Trezor (sUSDS vs gold), run by .github/workflows/sec-fundamentals.yml
// on the existing weekday 21:45 UTC schedule. Public market data only (no portfolio data):
//   US10Y (^TNX, %), DXY (DX-Y.NYB), VIX (^VIX), S&P 500 (^GSPC) — Yahoo Finance chart, daily closes,
//   with 1-month (≈21 trading days) change / trend. The file is only rewritten when the fetch succeeded.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const UA = 'Mozilla/5.0';
const OUT = 'public/data/macro-feed.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function chart(sym) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=6mo&interval=1d`, { headers: { 'User-Agent': UA } }).catch(() => null);
    if (r?.ok) {
      const j = await r.json();
      const res = j?.chart?.result?.[0];
      const ts = res?.timestamp ?? [];
      const closes = res?.indicators?.quote?.[0]?.close ?? [];
      const rows = ts.map((t, k) => ({ t, c: closes[k] })).filter((x) => typeof x.c === 'number' && Number.isFinite(x.c) && x.c > 0);
      if (rows.length >= 25) return rows;
      return null;
    }
    if (r && r.status !== 429) return null;
    await sleep(1500 * (i + 1));
  }
  return null;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
function series(rows) {
  const last = rows[rows.length - 1];
  const m1 = rows[Math.max(0, rows.length - 22)];
  return {
    value: r3(last.c),
    value1mAgo: r3(m1.c),
    change1m: r3(last.c - m1.c),
    change1mPct: r3(((last.c - m1.c) / m1.c) * 100),
    sma50: r3(rows.slice(-50).reduce((s, x) => s + x.c, 0) / Math.min(50, rows.length)),
    asOf: new Date(last.t * 1000).toISOString().slice(0, 10),
  };
}

const [tnx, dxy, vix, spx] = await Promise.all([chart('^TNX'), chart('DX-Y.NYB'), chart('^VIX'), chart('^GSPC')]);
if (!tnx || !dxy || !vix || !spx) {
  console.error('macro feed: fetch failed — keeping last file', { tnx: !!tnx, dxy: !!dxy, vix: !!vix, spx: !!spx });
  process.exit(0);
}
const out = {
  source: 'Yahoo Finance chart (^TNX US10Y, DX-Y.NYB DXY, ^VIX, ^GSPC), daily close',
  generatedAt: new Date().toISOString(),
  us10y: series(tnx),
  dxy: series(dxy),
  vix: series(vix),
  spx: series(spx),
};
const strip = (o) => JSON.stringify({ ...o, generatedAt: undefined });
if (existsSync(OUT)) {
  try {
    if (strip(JSON.parse(readFileSync(OUT, 'utf8'))) === strip(out)) {
      console.log('unchanged', OUT);
      process.exit(0);
    }
  } catch {
    /* rewrite */
  }
}
mkdirSync('public/data', { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log('wrote', OUT, JSON.stringify({ us10y: out.us10y.value, dxy: out.dxy.value, vix: out.vix.value, spx: out.spx.value }));
