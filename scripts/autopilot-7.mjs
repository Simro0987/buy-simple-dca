#!/usr/bin/env node
// Phase 10 — 07:00 Europe/Zurich Autopilot (GitHub Action .github/workflows/autopilot-7.yml).
// Public data only; nothing sensitive is written: output public/data/autopilot.json contains the command, public
// market numbers and broken-thesis quarantine timestamps of public watchlist symbols.
// Scheduled twice (05:00 and 06:00 UTC) to cover CEST/CET; the time guard runs only when the Zurich local hour is 07.
// Notifications: reads NTFY_TOPIC / DISCORD_WEBHOOK_URL from Actions secrets; if unset, only the JSON is written.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { buildAutopilotCommand, formatAutopilotMessage } from './autopilot-core.mjs';

const OUT = 'public/data/autopilot.json';
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);
const UA = 'Mozilla/5.0';
const getJson = async (url, opt = {}) => {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, ...opt });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
};

const zurichHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
if (process.env.GITHUB_EVENT_NAME === 'schedule' && zurichHour !== 7) {
  console.log(`skip: Zurich hour ${zurichHour} ≠ 07`);
  process.exit(0);
}

const prev = readJson(OUT);
const macro = readJson('public/data/macro-feed.json');
const rwa = readJson('public/data/rwa-universe.json');
const analysis = readJson('public/data/analysis-fundamentals.json');

// BTC cycle proxy from public daily candles (Coinbase): percentile of price vs 200W SMA distance is not S_BTC;
// use MVRV-free public proxy: position of price within 4-year range + distance to 200D SMA → 0..100.
const candles = await getJson('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400');
let sBtc = null;
let btcPx = null;
let buyNow = false;
if (Array.isArray(candles) && candles.length > 200) {
  const closes = candles.map((c) => Number(c[4])).reverse();
  btcPx = closes.at(-1);
  const win = closes.slice(-1460);
  const lo = Math.min(...win);
  const hi = Math.max(...win);
  const pos = hi > lo ? ((btcPx - lo) / (hi - lo)) * 100 : 50;
  const sma200 = closes.slice(-200).reduce((a, b) => a + b, 0) / 200;
  const dist = ((btcPx / sma200 - 1) * 100 + 30) / 60 * 100; // −30 % → 0, +30 % → 100
  sBtc = Math.round(Math.max(0, Math.min(100, 0.6 * pos + 0.4 * Math.max(0, Math.min(100, dist)))) * 10) / 10;
  const ch7 = closes.length > 8 ? (btcPx / closes.at(-8) - 1) * 100 : 0;
  buyNow = ch7 <= -10;
}

// pegs
const cg = await getJson('https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd');
const llama = await getJson('https://coins.llama.fi/prices/current/arbitrum:0xddb46999f8891663a8f2828d25298f70416d7610,arbitrum:0x6491c05A82219b8D1479057361ff1654749b876b');
const usdcUsd = cg?.['usd-coin']?.usd ?? null;
const coinPx = (k) => Object.entries(llama?.coins ?? {}).find(([key]) => key.toLowerCase() === k)?.[1]?.price ?? null;
const usdsUsd = coinPx('arbitrum:0x6491c05a82219b8d1479057361ff1654749b876b');
const susdsPx = coinPx('arbitrum:0xddb46999f8891663a8f2828d25298f70416d7610');

// RWA opportunities: stocks with live price ≤ kupuj pod (Graham intrinsic × 0.7), same rule as the app
const opportunities = [];
const ranking = [];
for (const t of rwa?.tokens ?? []) {
  if (t.assetClass !== 'TOKENIZED_STOCK' || !t.fundamentals?.epsTtm || t.fundamentals.epsTtm <= 0 || !t.priceUsd) continue;
  const g = Math.max(0, Math.min(10, t.fundamentals.epsGrowth5yPct ?? 0));
  const intrinsic = t.fundamentals.epsTtm * (8.5 + 2 * g);
  const entry = intrinsic * 0.7;
  const mos = (1 - t.priceUsd / intrinsic) * 100;
  ranking.push({ symbol: t.symbol, score: mos });
  if (t.priceUsd <= entry && (t.solanaLiquidityUsd ?? 0) >= 100000) opportunities.push({ symbol: t.symbol, score: mos });
}
ranking.sort((a, b) => b.score - a.score);
opportunities.sort((a, b) => b.score - a.score);

// broken thesis (public proxy): price > 40 % above kupuj pod AND last-quarter revenue YoY < −10 %
const broken = [];
for (const t of rwa?.tokens ?? []) {
  const f = analysis?.stocks?.[t.symbol];
  if (!t.fundamentals?.epsTtm || !t.priceUsd) continue;
  const g = Math.max(0, Math.min(10, t.fundamentals.epsGrowth5yPct ?? 0));
  const entry = t.fundamentals.epsTtm * (8.5 + 2 * g) * 0.7;
  const yoy = f?.lastQuarter?.revenueYoYPct;
  if (t.priceUsd > entry * 1.4 && typeof yoy === 'number' && yoy < -10) broken.push(t.symbol);
}

const result = buildAutopilotCommand({
  sBtc,
  buyTimerBuyNow: buyNow,
  opportunities,
  ranking: ranking.map((r) => r.symbol),
  peg: { usdcUsd, usdsUsd, susdsUsd: susdsPx, susdsPrevUsd: prev?.public?.susdsUsd ?? null },
  criticalSk: [],
  brokenTheses: broken,
  quarantinePrev: prev?.quarantine ?? {},
  nowMs: Date.now(),
});

const out = {
  generatedAt: new Date().toISOString(),
  command: result.command,
  level: result.level,
  detailsSk: result.detailsSk,
  buyTarget: result.buyTarget,
  redirected: result.redirected,
  quarantine: result.quarantine,
  public: { btcPriceUsd: btcPx, sBtcProxy: sBtc, usdcUsd, usdsUsd, susdsUsd: susdsPx, vix: macro?.vix?.value ?? null, us10y: macro?.us10y?.value ?? null, opportunities: opportunities.slice(0, 5) },
  note: 'Public data only. sBtcProxy is a public-data cycle proxy, not the in-app S_BTC.',
};
mkdirSync('public/data', { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(result.command);

const msg = formatAutopilotMessage(result, out.generatedAt);
const topic = process.env.NTFY_TOPIC?.trim();
const discord = process.env.DISCORD_WEBHOOK_URL?.trim();
if (topic) {
  const url = topic.startsWith('http') ? topic : `https://ntfy.sh/${encodeURIComponent(topic)}`;
  const r = await fetch(url, { method: 'POST', body: msg, headers: { Title: 'BTC Advisor 7:00 Autopilot' } }).catch(() => null);
  console.log('ntfy:', r?.status ?? 'failed');
}
if (discord) {
  const r = await fetch(discord, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: msg.slice(0, 1900) }) }).catch(() => null);
  console.log('discord:', r?.status ?? 'failed');
}
if (!topic && !discord) console.log('no notification secrets set — JSON written only');
