#!/usr/bin/env node
// Phase 8 — free, keyless data files for the RWA engine (run by .github/workflows/sec-fundamentals.yml):
//  · public/data/rwa-universe.json — tokenized stocks / ETFs / commodities (Backed xStocks registry) with Solana
//    liquidity (Jupiter price v3), deployments on allowed DCA chains, fundamentals (SEC for US/ADR via
//    public/fundamentals, Yahoo quoteSummary for global names), class + dividend policy labels.
//  · public/data/etf-holdings.json — Top-10 holdings + weights (Yahoo topHoldings) for every ETF in the universe
//    (no hardcoded weights).
//  · public/data/rwa-macro.json — S&P 500 close vs 200D SMA and VIX (Yahoo chart, daily).
// Every file is only rewritten when the fetch succeeded; on failure the last committed file stays (fallback).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

// Yahoo throttles full browser UAs from servers (429); the short UA is accepted.
const UA = 'Mozilla/5.0';
const addr = (a) => String(a ?? '').replace(/^(svm|evm):/, '');
const MIN_LIQ_USD = 50_000; // universe floor; the client applies the stricter engine gates
const ALLOWED = { Solana: 'SOLANA', Arbitrum: 'ARBITRUM', Base: 'BASE', Optimism: 'OPTIMISM', Polygon: 'POLYGON', Avalanche: 'AVALANCHE', BinanceSmartChain: 'BNB', HyperEVM: 'HYPERLIQUID' };
// Core Akcie anchors are always listed (even when Solana liquidity is thin) so the engine can compare them.
const CORE_ALWAYS = new Set(['SPYx', 'bCSPX', 'BRK.Bx', 'GLDx', 'QQQx']);
// Spot only: leveraged / inverse products are excluded from the universe.
const LEVERAGED = /\b(2x|3x|ultra|leveraged|inverse|bear|short)\b|^(TQQQ|SQQQ|SOXL|SOXS|UPRO|SPXU|TSLL|NVDL|MSTU|MSTX)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v?.raw === 'number' && Number.isFinite(v.raw) ? v.raw : null);

let cookie = '';
let crumb = '';
async function yahooInit() {
  const r = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' }).catch(() => null);
  const set = r?.headers?.getSetCookie?.() ?? [];
  cookie = set.map((c) => c.split(';')[0]).join('; ');
  const c = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } }).catch(() => null);
  crumb = c && c.ok ? (await c.text()).trim() : '';
  return !!crumb;
}
async function yj(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Cookie: cookie } }).catch(() => null);
    if (r?.ok) return r.json();
    if (r && r.status !== 429) return null;
    await sleep(1500 * (i + 1));
  }
  return null;
}
const quoteSummary = (sym, modules) =>
  yj(`https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}?modules=${modules}&crumb=${encodeURIComponent(crumb)}`).then((j) => j?.quoteSummary?.result?.[0] ?? null);

async function yahooSymbolForIsin(isin, hint) {
  const j = await yj(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=5&newsCount=0`);
  const qs = (j?.quotes ?? []).filter((q) => q.symbol);
  const q = qs.find((x) => x.symbol.split('.')[0] === hint) ?? qs[0];
  return q ? { symbol: q.symbol, quoteType: q.quoteType ?? null } : null;
}

function classify(t, quoteType) {
  const n = `${t.name} ${t.description ?? ''}`;
  if (quoteType === 'ETF' || quoteType === 'MUTUALFUND') return /\b(gold|silver|platinum|palladium|copper|crude|commodit)/i.test(n) ? 'TOKENIZED_COMMODITY' : 'TOKENIZED_ETF';
  if (quoteType === 'EQUITY') return 'TOKENIZED_STOCK';
  if (/\b(gold|silver|platinum|palladium|copper|crude|commodit)/i.test(n)) return 'TOKENIZED_COMMODITY';
  if (/\b(etf|ucits|index|trust|fund|spdr|ishares|vanguard|invesco)\b/i.test(n)) return 'TOKENIZED_ETF';
  return 'TOKENIZED_STOCK';
}
const dividendPolicy = (t, cls) => (cls === 'TOKENIZED_ETF' && /\bacc\b|accumulat/i.test(`${t.name} ${t.description ?? ''}`) ? 'ACCUMULATING' : 'AUTO_DRIP');
const region = (isin) => {
  const cc = (isin ?? '').slice(0, 2);
  if (cc === 'US') return 'US';
  if (['JP', 'KR', 'CN', 'HK', 'TW', 'SG', 'IN', 'AU'].includes(cc)) return 'ASIA';
  if (['BR', 'MX', 'ZA', 'TR', 'ID', 'TH', 'MY', 'PH', 'CL', 'AR'].includes(cc)) return 'EM';
  return 'EUROPE';
};

function writeIfChanged(path, obj, stampKey = 'generatedAt') {
  const strip = (o) => JSON.stringify({ ...o, [stampKey]: undefined });
  if (existsSync(path)) {
    try {
      if (strip(JSON.parse(readFileSync(path, 'utf8'))) === strip(obj)) return console.log('unchanged', path);
    } catch {
      /* rewrite */
    }
  }
  mkdirSync(path.split('/').slice(0, -1).join('/'), { recursive: true });
  writeFileSync(path, JSON.stringify(obj, null, 1) + '\n');
  console.log('wrote', path);
}

async function macro() {
  const chart = async (s) => (await yj(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?range=1y&interval=1d`))?.chart?.result?.[0];
  const [spx, vix] = await Promise.all([chart('^GSPC'), chart('^VIX')]);
  const closes = (r) => (r?.indicators?.quote?.[0]?.close ?? []).filter((x) => typeof x === 'number' && x > 0);
  const s = closes(spx), v = closes(vix);
  if (s.length < 200 || v.length < 5) throw new Error('macro: Yahoo chart unavailable');
  const sma200 = s.slice(-200).reduce((a, b) => a + b, 0) / 200;
  return {
    source: 'Yahoo Finance chart (^GSPC, ^VIX), daily close',
    generatedAt: new Date().toISOString(),
    asOf: new Date((spx.timestamp?.at(-1) ?? 0) * 1000).toISOString().slice(0, 10),
    spxClose: Number(s.at(-1).toFixed(2)),
    spxSma200: Number(sma200.toFixed(2)),
    vix: Number(v.at(-1).toFixed(2)),
  };
}

async function main() {
  const okY = await yahooInit();
  console.log('yahoo crumb', okY);
  try {
    writeIfChanged('public/data/rwa-macro.json', await macro());
  } catch (e) {
    console.error(String(e));
  }

  const reg = await fetch('https://api.backed.fi/api/v1/token', { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const nodes = reg?.nodes ?? [];
  if (!nodes.length) return void console.error('xStocks registry unavailable — keeping last files');
  const tokens = nodes
    .filter((t) => !t.isTradingHalted)
    .map((t) => ({ t, sol: t.deployments.find((d) => d.network === 'Solana')?.address }))
    .map((x) => ({ ...x, sol: x.sol ? addr(x.sol) : null }))
    .filter((x) => x.sol || CORE_ALWAYS.has(x.t.symbol));
  // Solana liquidity + 24h volume (DexScreener, 30 mints per call, free / keyless)
  const liq = {};
  for (let i = 0; i < tokens.length; i += 30) {
    const ids = tokens.slice(i, i + 30).map((x) => x.sol).filter(Boolean);
    let j = null;
    for (let k = 0; k < 3 && !j; k++) {
      j = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${ids.join(',')}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (!j) await sleep(2000 * (k + 1));
    }
    for (const p of Array.isArray(j) ? j : []) {
      const m = p?.baseToken?.address;
      if (!m || !ids.includes(m)) continue;
      const cur = liq[m] ?? { liquidity: 0, volume24h: 0, price: null, dex: null };
      const l = Number(p?.liquidity?.usd) || 0;
      if (l > cur.liquidity) Object.assign(cur, { liquidity: l, price: Number(p.priceUsd) || null, dex: p.dexId ?? null });
      cur.volume24h += Number(p?.volume?.h24) || 0;
      liq[m] = cur;
    }
    await sleep(250);
  }
  // Core anchors without a Solana mint (e.g. bCSPX): best EVM pool on an allowed chain.
  const evmLiq = {};
  for (const x of tokens.filter((y) => !y.sol)) {
    for (const [net, ds] of [['Arbitrum', 'arbitrum'], ['Base', 'base'], ['BinanceSmartChain', 'bsc'], ['Polygon', 'polygon'], ['Avalanche', 'avalanche']]) {
      const a = x.t.deployments.find((d) => d.network === net)?.address;
      if (!a) continue;
      const j = await fetch(`https://api.dexscreener.com/tokens/v1/${ds}/${addr(a)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      for (const p of Array.isArray(j) ? j : []) {
        const l = Number(p?.liquidity?.usd) || 0;
        if (l > (evmLiq[x.t.symbol]?.liquidity ?? 0)) evmLiq[x.t.symbol] = { liquidity: l, volume24h: Number(p?.volume?.h24) || 0, dex: p.dexId ?? null, chain: ALLOWED[net] };
      }
      await sleep(250);
    }
  }
  const liquid = tokens
    .filter((x) => !LEVERAGED.test(x.t.name) && !LEVERAGED.test(x.t.underlyingSymbol ?? ''))
    .filter((x) => CORE_ALWAYS.has(x.t.symbol) || (liq[x.sol]?.liquidity ?? 0) >= MIN_LIQ_USD);
  console.log('universe', tokens.length, 'liquid', liquid.length);

  const sec = existsSync('public/fundamentals/xstocks.json') ? JSON.parse(readFileSync('public/fundamentals/xstocks.json', 'utf8')).tickers ?? {} : {};
  const out = [];
  const etfs = [];
  for (const { t, sol } of liquid) {
    const u = t.underlyingSymbol;
    const ys = okY ? await yahooSymbolForIsin(t.underlyingIsin, u) : null;
    const yahoo = ys?.symbol ?? null;
    const cls = classify(t, ys?.quoteType ?? null);
    let f = null;
    if (cls === 'TOKENIZED_STOCK' && sec[u]?.epsTtm != null) {
      f = { source: 'SEC', epsTtm: sec[u].epsTtm, roePct: sec[u].roePct ?? null, epsGrowth5yPct: sec[u].epsGrowth5yPct ?? null };
    } else if (cls === 'TOKENIZED_STOCK' && yahoo) {
      const q = await quoteSummary(yahoo, 'defaultKeyStatistics,financialData,price,summaryDetail');
      const eps = num(q?.defaultKeyStatistics?.trailingEps);
      const roe = num(q?.financialData?.returnOnEquity);
      const g = num(q?.financialData?.earningsGrowth);
      const ccy = q?.price?.currency ?? null;
      // EPS must be in USD to compare against the USD token price; non-USD listings keep P/E via ratio instead.
      const pe = num(q?.summaryDetail?.trailingPE) ?? (eps && num(q?.price?.regularMarketPrice) ? num(q.price.regularMarketPrice) / eps : null);
      if (eps !== null) f = { source: 'Yahoo', epsTtm: ccy === 'USD' ? eps : null, peTtm: pe === null ? null : Number(pe.toFixed(2)), roePct: roe === null ? null : Number((roe * 100).toFixed(2)), epsGrowth5yPct: g === null ? null : Number((g * 100).toFixed(2)), currency: ccy };
      await sleep(300);
    }
    if (cls === 'TOKENIZED_ETF' && yahoo) etfs.push({ token: t.symbol, yahoo });
    // Token security (RugCheck, free): freeze / permanent-delegate / mint authority → "RWA Freeze riziko" badge
    let security = null;
    if (sol) {
      const rc = await fetch(`https://api.rugcheck.xyz/v1/tokens/${sol}/report/summary`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (rc) {
        const names = (rc.risks ?? []).map((r) => String(r.name).toLowerCase());
        security = {
          source: 'RugCheck',
          score: typeof rc.score_normalised === 'number' ? rc.score_normalised : (rc.score ?? null),
          freezeAuthority: names.some((x) => x.includes('freeze')),
          permanentControl: names.some((x) => x.includes('permanent')),
          mintAuthority: names.some((x) => x.includes('mint authority')),
          tokenProgram: rc.tokenProgram ?? null,
        };
      }
      await sleep(350);
    }
    out.push({
      symbol: t.symbol,
      name: t.name,
      isin: t.isin,
      underlying: u,
      underlyingIsin: t.underlyingIsin,
      yahoo,
      assetClass: cls,
      region: region(t.underlyingIsin),
      dividends: dividendPolicy(t, cls),
      deployments: Object.fromEntries(t.deployments.filter((d) => ALLOWED[d.network]).map((d) => [ALLOWED[d.network], addr(d.address)])),
      solanaMint: sol,
      evmPool: evmLiq[t.symbol] ?? null,
      solanaLiquidityUsd: Math.round(liq[sol]?.liquidity ?? 0),
      solanaVolume24hUsd: Math.round(liq[sol]?.volume24h ?? 0),
      solanaDex: liq[sol]?.dex ?? null,
      priceUsd: liq[sol]?.price ?? null,
      fundamentals: f,
      security,
    });
  }
  out.sort((a, b) => b.solanaLiquidityUsd - a.solanaLiquidityUsd);
  writeIfChanged('public/data/rwa-universe.json', { source: 'Backed xStocks registry + Jupiter price v3 + SEC EDGAR / Yahoo quoteSummary', generatedAt: new Date().toISOString(), minLiquidityUsd: MIN_LIQ_USD, tokens: out });

  if (okY && etfs.length) {
    const holdings = {};
    for (const e of etfs) {
      const q = await quoteSummary(e.yahoo, 'topHoldings');
      const h = (q?.topHoldings?.holdings ?? []).map((x) => ({ symbol: x.symbol, name: x.holdingName, weightPct: Number(((num(x.holdingPercent) ?? 0) * 100).toFixed(3)) })).filter((x) => x.weightPct > 0);
      if (h.length) holdings[e.token] = { yahoo: e.yahoo, top: h.slice(0, 15) };
      await sleep(300);
    }
    if (Object.keys(holdings).length) writeIfChanged('public/data/etf-holdings.json', { source: 'Yahoo Finance topHoldings', generatedAt: new Date().toISOString(), etfs: holdings });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
