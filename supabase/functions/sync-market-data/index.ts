import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface DailyCandle {
  ts: number;
  high: number;
  low: number;
  close: number;
}

interface AssetMarketMetrics {
  symbol: string;
  price_usd: number | null;
  price_btc: number | null;
  change_24h_pct: number | null;
  change_7d_pct: number | null;
  atr_14d_usd: number | null;
  volatility_pct: number | null;
  alt_btc_percentile_2y: number | null;
  alt_btc_20w_sma: number | null;
  alt_btc_90d_low: number | null;
  source: string;
  sanity_ok: boolean;
  sanity_reason: string | null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5000, init?: RequestInit): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 5000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': BROWSER_UA },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function computeSma(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

function computeEma(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  const k = 2 / (period + 1);
  let ema = 0;
  for (let i = 0; i < period; i++) ema += values[i];
  ema /= period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function computeAtr14(candles: DailyCandle[]): number | null {
  if (candles.length < 15) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose),
    );
    trs.push(tr);
  }
  if (trs.length < 14) return null;
  let atr = 0;
  for (let i = trs.length - 14; i < trs.length; i++) atr += trs[i];
  return atr / 14;
}

function computeDailyVolatilityPct(closes: number[], period = 30): number | null {
  if (closes.length < period + 1) return null;
  const rets: number[] = [];
  for (let i = closes.length - period; i < closes.length; i++) {
    const prev = closes[i - 1];
    if (prev > 0) rets.push((closes[i] - prev) / prev);
  }
  if (rets.length < 5) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return Math.sqrt(variance) * Math.sqrt(365) * 100;
}

function toWeeklyCloses(candles: DailyCandle[]): number[] {
  const weekly: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if ((candles.length - 1 - i) % 7 === 0) {
      weekly.push(candles[i].close);
    }
  }
  return weekly;
}

function computeRsiSeries(values: number[], period = 14): number[] {
  if (values.length < period + 1) return [];
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out: number[] = [];
  const pushRsi = () => {
    if (avgLoss === 0) out.push(100);
    else {
      const rs = avgGain / avgLoss;
      out.push(100 - 100 / (1 + rs));
    }
  };
  pushRsi();
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
    pushRsi();
  }
  return out;
}

function percentileRank(series: number[], current: number): number | null {
  if (!series.length || !Number.isFinite(current)) return null;
  let below = 0;
  for (const v of series) {
    if (v <= current) below++;
  }
  return (below / series.length) * 100;
}

function isUsEquityMarketOpen(now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  const totalMinutes = hour * 60 + minute;
  return totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60;
}

async function fetchBinanceDaily(symbol: string, daysNeeded: number): Promise<DailyCandle[] | null> {
  const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];
  for (const host of hosts) {
    try {
      const firstLimit = Math.min(1000, daysNeeded);
      const first = await fetchJsonWithTimeout<unknown[][]>(
        `${host}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${firstLimit}`,
        5000,
      );
      if (!Array.isArray(first) || first.length < 30) continue;
      let combined = first;
      if (daysNeeded > 1000 && first.length === 1000) {
        const earliestTs = Number(first[0][0]);
        const secondLimit = Math.min(1000, daysNeeded - 1000);
        const older = await fetchJsonWithTimeout<unknown[][]>(
          `${host}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${secondLimit}&endTime=${earliestTs - 1}`,
          5000,
        );
        if (Array.isArray(older) && older.length > 0) {
          combined = [...older, ...first];
        }
      }
      return combined.map((k) => ({
        ts: Number(k[0]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
      }));
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchCryptoCompareDaily(fsym: string, limit: number): Promise<DailyCandle[] | null> {
  const data = await fetchJsonWithTimeout<{
    Data?: { Data?: Array<{ time: number; high: number; low: number; close: number }> };
  }>(`https://min-api.cryptocompare.com/data/v2/histoday?fsym=${fsym}&tsym=USD&limit=${Math.min(limit, 2000)}`, 5000);
  const rows = data?.Data?.Data;
  if (!Array.isArray(rows) || rows.length < 30) return null;
  return rows
    .filter((r) => r.close > 0)
    .map((r) => ({ ts: r.time * 1000, high: r.high, low: r.low, close: r.close }));
}

async function fetchYahooDaily(ticker: string): Promise<DailyCandle[] | null> {
  const hosts = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
  for (const host of hosts) {
    const data = await fetchJsonWithTimeout<{
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
            }>;
          };
        }>;
      };
    }>(`${host}/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=2y`, 5000);
    const res = data?.chart?.result?.[0];
    const ts = res?.timestamp ?? [];
    const quote = res?.indicators?.quote?.[0];
    if (!ts.length || !quote?.close) continue;
    const out: DailyCandle[] = [];
    for (let i = 0; i < ts.length; i++) {
      const close = quote.close[i];
      if (typeof close === 'number' && Number.isFinite(close) && close > 0) {
        const high = typeof quote.high?.[i] === 'number' && quote.high[i]! > 0 ? quote.high[i]! : close;
        const low = typeof quote.low?.[i] === 'number' && quote.low[i]! > 0 ? quote.low[i]! : close;
        out.push({ ts: ts[i] * 1000, high, low, close });
      }
    }
    if (out.length >= 10) return out;
  }
  return null;
}

async function fetchStooqSpot(ticker: string): Promise<number | null> {
  const slug = `${ticker.toLowerCase()}.us`;
  const csv = await fetchTextWithTimeout(
    `https://stooq.com/q/l/?s=${encodeURIComponent(slug)}&f=sd2t2ohlcv&h&e=csv`,
    4500,
  );
  if (!csv) return null;
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return null;
  const cols = lines[1].split(',');
  const close = Number(cols[6]);
  return Number.isFinite(close) && close > 0 ? close : null;
}

async function fetchDefiLlamaPrices(coins: string[]): Promise<Record<string, number>> {
  const res = await fetchJsonWithTimeout<{ coins?: Record<string, { price?: number }> }>(
    `https://coins.llama.fi/prices/current/${coins.join(',')}`,
    5000,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res?.coins ?? {})) {
    if (typeof v?.price === 'number' && v.price > 0) out[k] = v.price;
  }
  return out;
}

async function fetchDefiLlamaPercentages(coins: string[], period: '24h' | '7d'): Promise<Record<string, number>> {
  const res = await fetchJsonWithTimeout<{ coins?: Record<string, number> }>(
    `https://coins.llama.fi/percentage/${coins.join(',')}?period=${period}`,
    4500,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res?.coins ?? {})) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

async function fetchCoinGeckoSimplePrices(ids: string[]): Promise<Record<string, number>> {
  const res = await fetchJsonWithTimeout<Record<string, { usd?: number }>>(
    `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd`,
    5000,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res ?? {})) {
    if (typeof v?.usd === 'number' && v.usd > 0) out[k] = v.usd;
  }
  return out;
}

async function fetchJupiterPrices(mints: string[]): Promise<Record<string, number>> {
  const res = await fetchJsonWithTimeout<{ data?: Record<string, { price?: string | number }> }>(
    `https://api.jup.ag/price/v2?ids=${mints.join(',')}`,
    4500,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res?.data ?? {})) {
    const p = Number(v?.price);
    if (Number.isFinite(p) && p > 0) out[k] = p;
  }
  return out;
}

/**
 * Fetches live Arbitrum Aave V3 USDC variable borrow APY:
 * 1) Primary: Arbitrum One public RPC on-chain `getReserveData(USDC)` (100% live, zero paywall)
 * 2) Secondary: DefiLlama yields API
 * Returns null / 'UNAVAILABLE' on failure — NEVER a hardcoded rate.
 */
async function fetchAaveArbitrumUsdcBorrowApy(): Promise<{
  apy: number | null;
  source: 'ONCHAIN_RPC' | 'DEFILLAMA_LIVE' | 'UNAVAILABLE';
}> {
  const rpcUrls = [
    'https://arb1.arbitrum.io/rpc',
    'https://arbitrum-one-rpc.publicnode.com',
  ];
  const callPayload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_call',
    params: [
      {
        to: '0x794a61358D6845594F94dc1DB02A252b5b4814aD', // Aave V3 Pool on Arbitrum One
        // getReserveData(0xaf88d065e77c8cC2239327C5EDb3A432268e5831) — Native Arbitrum USDC
        data: '0x35ea6a75000000000000000000000000af88d065e77c8cc2239327c5edb3a432268e5831',
      },
      'latest',
    ],
  });

  for (const rpc of rpcUrls) {
    const rpcRes = await fetchJsonWithTimeout<{ result?: string }>(rpc, 4000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: callPayload,
    });
    if (rpcRes?.result && rpcRes.result.startsWith('0x') && rpcRes.result.length >= 2 + 64 * 5) {
      try {
        const hex = rpcRes.result.slice(2);
        const varBorrowRay = BigInt('0x' + hex.slice(64 * 4, 64 * 5));
        const apr = Number(varBorrowRay) / 1e27;
        const apy = (Math.pow(1 + apr / 31536000, 31536000) - 1) * 100;
        if (Number.isFinite(apy) && apy >= 0 && apy < 200) {
          return { apy: Number(apy.toFixed(2)), source: 'ONCHAIN_RPC' };
        }
      } catch {
        // try next RPC
      }
    }
  }

  interface LlamaPoolRow {
    project?: string;
    chain?: string;
    symbol?: string;
    apyBaseBorrow?: number | null;
    apyBorrow?: number | null;
  }
  const pickBestApy = (rows: LlamaPoolRow[] | undefined): number | null => {
    if (!Array.isArray(rows)) return null;
    const matches = rows.filter(
      (r) =>
        (r.project ?? '').toLowerCase() === 'aave-v3' &&
        (r.chain ?? '').toLowerCase() === 'arbitrum' &&
        (r.symbol ?? '').toUpperCase().startsWith('USDC'),
    );
    const exact = matches.find((m) => (m.symbol ?? '').toUpperCase() === 'USDC') ?? matches[0];
    const raw = exact?.apyBaseBorrow ?? exact?.apyBorrow ?? null;
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < 200
      ? Number(raw.toFixed(2))
      : null;
  };

  const poolsData = await fetchJsonWithTimeout<{ data?: LlamaPoolRow[] }>('https://yields.llama.fi/pools', 4500);
  const fallbackApy = pickBestApy(poolsData?.data);
  if (fallbackApy !== null) return { apy: fallbackApy, source: 'DEFILLAMA_LIVE' };

  return { apy: null, source: 'UNAVAILABLE' };
}

async function fetchHyperliquidHypeDaily(): Promise<DailyCandle[] | null> {
  const now = Date.now();
  const startTime = now - 730 * 86400 * 1000;
  const res = await fetchJsonWithTimeout<Array<{ t: number; h: string; l: string; c: string }>>(
    'https://api.hyperliquid.xyz/info',
    5000,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'candleSnapshot',
        req: { coin: 'HYPE', interval: '1d', startTime, endTime: now },
      }),
    },
  );
  if (!Array.isArray(res) || res.length < 15) return null;
  return res
    .map((c) => ({ ts: Number(c.t), high: Number(c.h), low: Number(c.l), close: Number(c.c) }))
    .filter((c) => c.close > 0);
}

function buildAssetMetrics(
  symbol: string,
  candles: DailyCandle[] | null,
  btcMapByDay: Map<number, number>,
  btcPriceUsd: number,
  source: string,
  backupPriceUsd?: number | null,
  overrideSpotUsd?: number | null,
  fallbackChange24h?: number | null,
  fallbackChange7d?: number | null,
): AssetMarketMetrics {
  const spot =
    overrideSpotUsd && overrideSpotUsd > 0
      ? overrideSpotUsd
      : candles && candles.length > 0
        ? candles[candles.length - 1].close
        : backupPriceUsd && backupPriceUsd > 0
          ? backupPriceUsd
          : null;

  if (!spot || !Number.isFinite(spot) || spot <= 0) {
    return {
      symbol,
      price_usd: null,
      price_btc: null,
      change_24h_pct: null,
      change_7d_pct: null,
      atr_14d_usd: null,
      volatility_pct: null,
      alt_btc_percentile_2y: null,
      alt_btc_20w_sma: null,
      alt_btc_90d_low: null,
      source,
      sanity_ok: false,
      sanity_reason: `Chýba živá cena pre ${symbol}`,
    };
  }

  const closes = candles ? candles.map((c) => c.close) : [];
  const prev1 = closes.length >= 2 ? closes[closes.length - 2] : null;
  const prev7 = closes.length >= 8 ? closes[closes.length - 8] : null;
  const change24h = prev1 && prev1 > 0 ? ((spot - prev1) / prev1) * 100 : (fallbackChange24h ?? null);
  const change7d = prev7 && prev7 > 0 ? ((spot - prev7) / prev7) * 100 : (fallbackChange7d ?? null);
  const atr14 = candles ? computeAtr14(candles) : null;
  const volPct = computeDailyVolatilityPct(closes, 30);

  const ratioSeries: number[] = [];
  if (candles) {
    const recent = candles.slice(-730);
    for (const c of recent) {
      const dayKey = Math.floor(c.ts / 86400000);
      const btcDayPrice = btcMapByDay.get(dayKey) ?? btcMapByDay.get(dayKey - 1) ?? btcMapByDay.get(dayKey + 1);
      if (btcDayPrice && btcDayPrice > 0) {
        ratioSeries.push(c.close / btcDayPrice);
      }
    }
  }
  const currentRatio = btcPriceUsd > 0 ? spot / btcPriceUsd : null;
  const pct2y = currentRatio !== null && ratioSeries.length >= 30 ? percentileRank(ratioSeries, currentRatio) : null;
  const sma20w =
    ratioSeries.length >= 140
      ? computeSma(ratioSeries, 140)
      : computeSma(ratioSeries, Math.min(ratioSeries.length, 60));
  const last90 = ratioSeries.slice(-90);
  const low90d = last90.length >= 10 ? Math.min(...last90) : null;

  let sanityOk = true;
  let sanityReason: string | null = null;
  if (change24h !== null && Math.abs(change24h) > 50) {
    if (backupPriceUsd && backupPriceUsd > 0) {
      const diffFromBackupPct = Math.abs((spot - backupPriceUsd) / backupPriceUsd) * 100;
      if (diffFromBackupPct > 10) {
        sanityOk = false;
        sanityReason = `Anomália >50 % za 24h bez potvrdenia záložného zdroja (${change24h.toFixed(1)} %)`;
      }
    } else {
      sanityOk = false;
      sanityReason = `Anomália >50 % za 24h bez záložného zdroja (${change24h.toFixed(1)} %)`;
    }
  }

  return {
    symbol,
    price_usd: spot,
    price_btc: currentRatio,
    change_24h_pct: change24h,
    change_7d_pct: change7d,
    atr_14d_usd: atr14,
    volatility_pct: volPct,
    alt_btc_percentile_2y: pct2y,
    alt_btc_20w_sma: sma20w,
    alt_btc_90d_low: low90d,
    source,
    sanity_ok: sanityOk,
    sanity_reason: sanityReason,
  };
}

// Solana xStocks canonical mint addresses
const XSTOCK_MINTS = {
  MSTRx: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ',
  SPYx: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
  'BRK.Bx': 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x',
  GLDx: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    let mstrBtcHoldings = 580955;
    let mstrDilutedShares = 305000000;
    let activeSymbols: string[] = [];
    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (typeof body?.mstr_btc_holdings === 'number' && body.mstr_btc_holdings > 0) {
          mstrBtcHoldings = body.mstr_btc_holdings;
        }
        if (typeof body?.mstr_diluted_shares === 'number' && body.mstr_diluted_shares > 0) {
          mstrDilutedShares = body.mstr_diluted_shares;
        }
        if (Array.isArray(body?.active_symbols)) {
          activeSymbols = body.active_symbols.map(String);
        }
      } catch {
        // empty body is fine
      }
    }

    const btcCandles =
      (await fetchBinanceDaily('BTCUSDT', 1800)) ??
      (await fetchCryptoCompareDaily('BTC', 1800));

    if (!btcCandles || btcCandles.length < 200) {
      return new Response(
        JSON.stringify({
          error: 'Nepodarilo sa načítať historické dáta BTC z verejných API (Binance/CryptoCompare).',
          sanity_status: 'VERIFY_DATA',
        }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const btcCloses = btcCandles.map((c) => c.close);
    const btcPriceUsd = btcCloses[btcCloses.length - 1];
    const btcMapByDay = new Map<number, number>();
    for (const c of btcCandles) {
      btcMapByDay.set(Math.floor(c.ts / 86400000), c.close);
    }

    const btcWeeklyCloses = toWeeklyCloses(btcCandles);
    const btc200wSma = computeSma(btcWeeklyCloses, 200) ?? computeSma(btcCloses, Math.min(1400, btcCloses.length))!;
    const btc50wSma = computeSma(btcWeeklyCloses, 50) ?? computeSma(btcCloses, 350)!;
    const btc200dSma = computeSma(btcCloses, 200)!;
    const btc50dEma = computeEma(btcCloses, 50)!;
    const weeklyRsiSeries = computeRsiSeries(btcWeeklyCloses, 14);
    const btcWeeklyRsi = weeklyRsiSeries.length > 0 ? weeklyRsiSeries[weeklyRsiSeries.length - 1] : 50;

    const ratio200wSeries: number[] = [];
    for (let i = Math.max(200, btcWeeklyCloses.length - 208); i < btcWeeklyCloses.length; i++) {
      const smaAtI = computeSma(btcWeeklyCloses.slice(0, i + 1), 200);
      if (smaAtI && smaAtI > 0) ratio200wSeries.push(btcWeeklyCloses[i] / smaAtI);
    }
    const rsi4ySeries = weeklyRsiSeries.slice(-208);

    const includeOptional = activeSymbols.length === 0;
    const needUni = includeOptional || activeSymbols.includes('UNI');
    const needNear = includeOptional || activeSymbols.includes('NEAR');
    const needBmnr = includeOptional || activeSymbols.includes('BMNR');

    const llamaCoinKeys = [
      'coingecko:bitcoin',
      'coingecko:wrapped-bitcoin',
      'coingecko:ethereum',
      'ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0',
      'coingecko:wrapped-steth',
      'coingecko:solana',
      'coingecko:aave',
      'coingecko:chainlink',
      'coingecko:hyperliquid',
      'coingecko:pendle',
      'coingecko:render-token',
      'coingecko:uniswap',
      'coingecko:near',
      'ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD',
      'coingecko:susds',
      `solana:${XSTOCK_MINTS.MSTRx}`,
      `solana:${XSTOCK_MINTS.SPYx}`,
      `solana:${XSTOCK_MINTS['BRK.Bx']}`,
      `solana:${XSTOCK_MINTS.GLDx}`,
      'coingecko:microstrategy-xstock',
      'coingecko:sp500-xstock',
      'coingecko:berkshire-hathaway-xstock',
      'coingecko:gold-xstock',
      'coingecko:bitmine-xstock',
    ];

    const rwaPctKeys = [
      'coingecko:microstrategy-xstock',
      'coingecko:sp500-xstock',
      'coingecko:berkshire-hathaway-xstock',
      'coingecko:gold-xstock',
      'coingecko:bitmine-xstock',
    ];

    const [
      ethCandles,
      solCandles,
      aaveCandles,
      linkCandles,
      pendleCandles,
      renderCandles,
      hypeCandles,
      uniCandles,
      nearCandles,
      bmnrCandles,
      mstrCandles,
      gldCandles,
      spyCandles,
      brkCandles,
      llamaPrices,
      rwaPct24h,
      rwaPct7d,
      cgPrices,
      fngRes,
      realizedRes,
      aaveBorrowRes,
    ] = await Promise.all([
      fetchBinanceDaily('ETHUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('ETH', 740)),
      fetchBinanceDaily('SOLUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('SOL', 740)),
      fetchBinanceDaily('AAVEUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('AAVE', 740)),
      fetchBinanceDaily('LINKUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('LINK', 740)),
      fetchBinanceDaily('PENDLEUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('PENDLE', 740)),
      fetchBinanceDaily('RENDERUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('RENDER', 740)),
      fetchHyperliquidHypeDaily(),
      needUni ? fetchBinanceDaily('UNIUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('UNI', 740)) : Promise.resolve(null),
      needNear ? fetchBinanceDaily('NEARUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('NEAR', 740)) : Promise.resolve(null),
      needBmnr ? fetchYahooDaily('BMNR') : Promise.resolve(null),
      fetchYahooDaily('MSTR'),
      fetchYahooDaily('GLD'),
      fetchYahooDaily('SPY'),
      fetchYahooDaily('BRK-B'),
      fetchDefiLlamaPrices(llamaCoinKeys),
      fetchDefiLlamaPercentages(rwaPctKeys, '24h'),
      fetchDefiLlamaPercentages(rwaPctKeys, '7d'),
      fetchCoinGeckoSimplePrices([
        'bitcoin',
        'wrapped-steth',
        'solana',
        'aave',
        'chainlink',
        'hyperliquid',
        'pendle',
        'render-token',
        'uniswap',
        'near',
        'susds',
        'microstrategy-xstock',
        'sp500-xstock',
        'berkshire-hathaway-xstock',
        'gold-xstock',
        'bitmine-xstock',
      ]),
      fetchJsonWithTimeout<{ data?: Array<{ value?: string }> }>('https://api.alternative.me/fng/?limit=1', 4500),
      fetchJsonWithTimeout<Array<{ realizedPrice?: string | number }> | { realizedPrice?: string | number }>(
        'https://bitcoin-data.com/v1/realized-price/1',
        4000,
      ),
      fetchAaveArbitrumUsdcBorrowApy(),
    ]);

    // Tertiary fallback for any missing RWA symbol: Jupiter Price v2 + Stooq CSV
    const missingRwa =
      (!mstrCandles && !llamaPrices[`solana:${XSTOCK_MINTS.MSTRx}`] && !cgPrices['microstrategy-xstock']) ||
      (!spyCandles && !llamaPrices[`solana:${XSTOCK_MINTS.SPYx}`] && !cgPrices['sp500-xstock']) ||
      (!brkCandles && !llamaPrices[`solana:${XSTOCK_MINTS['BRK.Bx']}`] && !cgPrices['berkshire-hathaway-xstock']) ||
      (!gldCandles && !llamaPrices[`solana:${XSTOCK_MINTS.GLDx}`] && !cgPrices['gold-xstock']);

    const [jupPrices, stooqMstr, stooqSpy, stooqBrk, stooqGld] = missingRwa
      ? await Promise.all([
          fetchJupiterPrices(Object.values(XSTOCK_MINTS)),
          fetchStooqSpot('MSTR'),
          fetchStooqSpot('SPY'),
          fetchStooqSpot('BRK-B'),
          fetchStooqSpot('GLD'),
        ])
      : [{}, null, null, null, null];

    const fearGreedIndex = Number(fngRes?.data?.[0]?.value ?? NaN);
    const validFng = Number.isFinite(fearGreedIndex) ? Math.round(fearGreedIndex) : null;

    let realizedPrice: number | null = null;
    if (Array.isArray(realizedRes) && realizedRes[0]?.realizedPrice !== undefined) {
      const parsed = Number(realizedRes[0].realizedPrice);
      if (Number.isFinite(parsed) && parsed > 1000) realizedPrice = parsed;
    } else if (realizedRes && !Array.isArray(realizedRes) && realizedRes.realizedPrice !== undefined) {
      const parsed = Number(realizedRes.realizedPrice);
      if (Number.isFinite(parsed) && parsed > 1000) realizedPrice = parsed;
    }
    const mvrvSource: 'ONCHAIN' | 'FALLBACK_200WSMA' = realizedPrice ? 'ONCHAIN' : 'FALLBACK_200WSMA';
    const effectiveRealizedPrice = realizedPrice ?? btc200wSma;

    const wstEthSpot =
      llamaPrices['ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'] ??
      llamaPrices['coingecko:wrapped-steth'] ??
      cgPrices['wrapped-steth'] ??
      null;
    const ethSpot = llamaPrices['coingecko:ethereum'] ?? ethCandles?.[ethCandles.length - 1]?.close ?? null;
    const wstRatio = wstEthSpot && ethSpot && ethSpot > 0 ? wstEthSpot / ethSpot : null;
    const wstEthCandles =
      ethCandles && wstRatio
        ? ethCandles.map((c) => ({
            ts: c.ts,
            high: c.high * wstRatio,
            low: c.low * wstRatio,
            close: c.close * wstRatio,
          }))
        : null;

    const susdsSpot =
      llamaPrices['ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD'] ??
      llamaPrices['coingecko:susds'] ??
      cgPrices['susds'] ??
      null;

    const resolveRwaSpot = (
      candles: DailyCandle[] | null,
      mint: string | null,
      cgId: string,
      stooq: number | null,
      yahooLabel: string,
    ): { spot: number | null; source: string; backup: number | null } => {
      const llamaMint = mint ? llamaPrices[`solana:${mint}`] ?? null : null;
      const llamaCg = llamaPrices[`coingecko:${cgId}`] ?? null;
      const cg = cgPrices[cgId] ?? null;
      const jup = mint ? (jupPrices as Record<string, number>)[mint] ?? null : null;
      if (candles && candles.length > 0) {
        return { spot: candles[candles.length - 1].close, source: yahooLabel, backup: llamaMint ?? llamaCg ?? cg };
      }
      if (llamaMint) return { spot: llamaMint, source: 'DefiLlama (Solana xStock)', backup: cg ?? jup };
      if (llamaCg) return { spot: llamaCg, source: 'DefiLlama (xStock)', backup: cg ?? jup };
      if (cg) return { spot: cg, source: 'CoinGecko (xStock)', backup: jup ?? stooq };
      if (jup) return { spot: jup, source: 'Jupiter v2', backup: stooq };
      if (stooq) return { spot: stooq, source: 'Stooq CSV', backup: null };
      return { spot: null, source: yahooLabel, backup: null };
    };

    const mstrResolved = resolveRwaSpot(mstrCandles, XSTOCK_MINTS.MSTRx, 'microstrategy-xstock', stooqMstr, 'Yahoo Finance (MSTR)');
    const spyResolved = resolveRwaSpot(spyCandles, XSTOCK_MINTS.SPYx, 'sp500-xstock', stooqSpy, 'Yahoo Finance (SPY)');
    const brkResolved = resolveRwaSpot(brkCandles, XSTOCK_MINTS['BRK.Bx'], 'berkshire-hathaway-xstock', stooqBrk, 'Yahoo Finance (BRK-B)');
    const gldResolved = resolveRwaSpot(gldCandles, XSTOCK_MINTS.GLDx, 'gold-xstock', stooqGld, 'Yahoo Finance (GLD)');
    const bmnrResolved = resolveRwaSpot(bmnrCandles, null, 'bitmine-xstock', null, 'Yahoo Finance (BMNR)');

    const assets: Record<string, AssetMarketMetrics> = {
      BTC: buildAssetMetrics('BTC', btcCandles, btcMapByDay, btcPriceUsd, 'Binance Vision', llamaPrices['coingecko:bitcoin'] ?? cgPrices.bitcoin),
      MSTRx: buildAssetMetrics(
        'MSTRx',
        mstrCandles,
        btcMapByDay,
        btcPriceUsd,
        mstrResolved.source,
        mstrResolved.backup,
        mstrResolved.spot,
        rwaPct24h['coingecko:microstrategy-xstock'] ?? null,
        rwaPct7d['coingecko:microstrategy-xstock'] ?? null,
      ),
      wstETH: buildAssetMetrics('wstETH', wstEthCandles, btcMapByDay, btcPriceUsd, 'DefiLlama + ETH', cgPrices['wrapped-steth'], wstEthSpot),
      SOL: buildAssetMetrics('SOL', solCandles, btcMapByDay, btcPriceUsd, solCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:solana'] ?? cgPrices.solana),
      AAVE: buildAssetMetrics('AAVE', aaveCandles, btcMapByDay, btcPriceUsd, aaveCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:aave'] ?? cgPrices.aave),
      LINK: buildAssetMetrics('LINK', linkCandles, btcMapByDay, btcPriceUsd, linkCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:chainlink'] ?? cgPrices.chainlink),
      HYPE: buildAssetMetrics(
        'HYPE',
        hypeCandles,
        btcMapByDay,
        btcPriceUsd,
        hypeCandles ? 'Hyperliquid (HyperCore)' : 'DefiLlama/CoinGecko',
        llamaPrices['coingecko:hyperliquid'] ?? cgPrices.hyperliquid,
        llamaPrices['coingecko:hyperliquid'] ?? cgPrices.hyperliquid ?? undefined,
      ),
      PENDLE: buildAssetMetrics('PENDLE', pendleCandles, btcMapByDay, btcPriceUsd, pendleCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:pendle'] ?? cgPrices.pendle),
      RENDER: buildAssetMetrics('RENDER', renderCandles, btcMapByDay, btcPriceUsd, renderCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:render-token'] ?? cgPrices['render-token']),
      UNI: buildAssetMetrics('UNI', uniCandles, btcMapByDay, btcPriceUsd, uniCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:uniswap'] ?? cgPrices.uniswap),
      NEAR: buildAssetMetrics('NEAR', nearCandles, btcMapByDay, btcPriceUsd, nearCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:near'] ?? cgPrices.near),
      BMNR: buildAssetMetrics(
        'BMNR',
        bmnrCandles,
        btcMapByDay,
        btcPriceUsd,
        bmnrResolved.source,
        bmnrResolved.backup,
        bmnrResolved.spot,
        rwaPct24h['coingecko:bitmine-xstock'] ?? null,
        rwaPct7d['coingecko:bitmine-xstock'] ?? null,
      ),
      sUSDS: buildAssetMetrics(
        'sUSDS',
        susdsSpot ? [{ ts: Date.now(), high: susdsSpot, low: susdsSpot, close: susdsSpot }] : null,
        btcMapByDay,
        btcPriceUsd,
        'DefiLlama (sUSDS)',
        cgPrices.susds ?? susdsSpot,
        susdsSpot,
      ),
      GLDx: buildAssetMetrics(
        'GLDx',
        gldCandles,
        btcMapByDay,
        btcPriceUsd,
        gldResolved.source,
        gldResolved.backup,
        gldResolved.spot,
        rwaPct24h['coingecko:gold-xstock'] ?? null,
        rwaPct7d['coingecko:gold-xstock'] ?? null,
      ),
      SPYx: buildAssetMetrics(
        'SPYx',
        spyCandles,
        btcMapByDay,
        btcPriceUsd,
        spyResolved.source,
        spyResolved.backup,
        spyResolved.spot,
        rwaPct24h['coingecko:sp500-xstock'] ?? null,
        rwaPct7d['coingecko:sp500-xstock'] ?? null,
      ),
      'BRK.Bx': buildAssetMetrics(
        'BRK.Bx',
        brkCandles,
        btcMapByDay,
        btcPriceUsd,
        brkResolved.source,
        brkResolved.backup,
        brkResolved.spot,
        rwaPct24h['coingecko:berkshire-hathaway-xstock'] ?? null,
        rwaPct7d['coingecko:berkshire-hathaway-xstock'] ?? null,
      ),
    };

    const mstrSpot = assets.MSTRx.price_usd;
    const mstrMnav =
      mstrSpot && mstrSpot > 0 && btcPriceUsd > 0 && mstrBtcHoldings > 0 && mstrDilutedShares > 0
        ? (mstrSpot * mstrDilutedShares) / (mstrBtcHoldings * btcPriceUsd)
        : null;

    const optionalSet = new Set(['UNI', 'NEAR', 'BMNR']);
    const sanityWarnings: string[] = [];
    const sources: Record<string, string> = {};
    let fetchedCount = 0;
    let totalActiveCount = 0;
    let criticalAnomaly = false;

    for (const metric of Object.values(assets)) {
      if (metric.price_usd && metric.price_usd > 0) {
        sources[metric.symbol] = metric.source;
      }
      if (optionalSet.has(metric.symbol) && !activeSymbols.includes(metric.symbol)) continue;
      totalActiveCount++;
      if (metric.price_usd && metric.price_usd > 0) fetchedCount++;
      if (!metric.sanity_ok && metric.sanity_reason) {
        sanityWarnings.push(`${metric.symbol}: ${metric.sanity_reason}`);
        if (metric.sanity_reason.includes('Anomália >50 %')) criticalAnomaly = true;
      }
    }
    if (validFng === null) {
      sanityWarnings.push('Fear & Greed Index dočasne nedostupný (Alternative.me).');
    }

    // Secondary warnings never abort or lock weekly order computation; only missing BTC or systemic outage does.
    const coreCriticalBroken = !assets.BTC.sanity_ok || fetchedCount < Math.ceil(totalActiveCount * 0.5) || criticalAnomaly;
    const sanityStatus: 'OK' | 'STALE' | 'VERIFY_DATA' = coreCriticalBroken ? 'VERIFY_DATA' : 'OK';

    const nowIso = new Date().toISOString();
    const nasdaqOpen = isUsEquityMarketOpen();

    const cacheRow = {
      id: 'latest',
      updated_at: nowIso,
      fetched_at: nowIso,
      btc_price_usd: btcPriceUsd,
      btc_200w_sma: btc200wSma,
      btc_50w_sma: btc50wSma,
      btc_200d_sma: btc200dSma,
      btc_50d_ema: btc50dEma,
      btc_weekly_rsi: btcWeeklyRsi,
      btc_realized_price: effectiveRealizedPrice,
      mvrv_source: mvrvSource,
      fear_greed_index: validFng,
      mstr_mnav: mstrMnav,
      aave_usdc_borrow_apy: aaveBorrowRes.apy,
      aave_apy_source: aaveBorrowRes.source,
      nasdaq_open: nasdaqOpen,
      sanity_status: sanityStatus,
      sanity_warnings: sanityWarnings,
      payload: {
        assets,
        btc_ratio_200w_series: ratio200wSeries,
        btc_rsi_4y_series: rsi4ySeries,
        mstr_btc_holdings: mstrBtcHoldings,
        mstr_diluted_shares: mstrDilutedShares,
      },
    };

    const diagnostics = {
      sources,
      fetched_count: fetchedCount,
      total_count: totalActiveCount,
      warnings: sanityWarnings,
      aave_apy_source: aaveBorrowRes.source,
    };

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (supabaseUrl && serviceRoleKey) {
      try {
        const admin = createClient(supabaseUrl, serviceRoleKey);
        await admin.from('market_cache').upsert(cacheRow, { onConflict: 'id' });
      } catch {
        // Non-fatal if optional column migration hasn't been applied yet
        try {
          const admin = createClient(supabaseUrl, serviceRoleKey);
          const { aave_usdc_borrow_apy: _a, aave_apy_source: _b, fetched_at: _c, ...legacyRow } = cacheRow;
          await admin.from('market_cache').upsert(legacyRow, { onConflict: 'id' });
        } catch {
          // ignore
        }
      }
    }

    return new Response(JSON.stringify({ ...cacheRow, diagnostics }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Neočakávaná chyba synchronizácie trhových dát',
        sanity_status: 'VERIFY_DATA',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
