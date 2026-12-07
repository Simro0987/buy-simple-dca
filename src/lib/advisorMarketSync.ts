import { supabase } from '@/integrations/supabase/client';
import { rsiWilder, weeklyPivotS1 } from '@/lib/phase6/technicals';
import type {
  AdvisorSymbol,
  AiBriefingRow,
  AssetMarketMetrics,
  MarketCache,
  ProtocolAlertRow,
  SanitizedHeadlineItem,
} from '@/lib/advisorAssets';
import { isUsEquityMarketOpen } from '@/lib/cycleEngine';
import {
  evaluateProtocolTvl,
  evaluateSusdsPeg,
  evaluateWbtcPeg,
  mergeSkySusdsAlerts,
  normalizeSentinelProtocolKey,
  summarizeSentinelAlerts,
} from '@/lib/sentinelEngine';

export const STALE_CACHE_HOURS = 12;
export const AUTO_REFRESH_MINUTES = 60;

interface DailyCandle {
  ts: number;
  high: number;
  low: number;
  close: number;
}

export function getMarketCacheTimestamp(cache: MarketCache | null): number | null {
  const raw = cache?.fetched_at ?? cache?.updated_at;
  if (!raw) return null;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? null : ts;
}

export function isMarketCacheStale(cache: MarketCache | null, now = new Date()): boolean {
  const ts = getMarketCacheTimestamp(cache);
  if (ts === null) return true;
  return now.getTime() - ts > STALE_CACHE_HOURS * 3600 * 1000;
}

export function needsAutoRefreshOnOpen(cache: MarketCache | null, now = new Date()): boolean {
  const ts = getMarketCacheTimestamp(cache);
  if (ts === null || !cache?.btc_price_usd) return true;
  if (now.getTime() - ts > AUTO_REFRESH_MINUTES * 60 * 1000) return true;
  const assets = cache.payload?.assets;
  if (!assets) return true;
  // Also refresh automatically if any core Trezor RWA price is missing
  const requiredVault: AdvisorSymbol[] = ['sUSDS', 'GLDx', 'SPYx', 'BRK.Bx', 'MSTRx'];
  return requiredVault.some((sym) => !(assets[sym]?.price_usd && assets[sym]!.price_usd! > 0));
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5000, init?: RequestInit): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 4500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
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
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prevClose), Math.abs(cur.low - prevClose)));
  }
  if (trs.length < 14) return null;
  let sum = 0;
  for (let i = trs.length - 14; i < trs.length; i++) sum += trs[i];
  return sum / 14;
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
  const out: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if ((candles.length - 1 - i) % 7 === 0) out.push(candles[i].close);
  }
  return out;
}

function computeRsiSeries(values: number[], period = 14): number[] {
  if (values.length < period + 1) return [];
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gains.push(d > 0 ? d : 0);
    losses.push(d < 0 ? -d : 0);
  }
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out: number[] = [];
  const pushRsi = () => {
    out.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss));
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
  for (const v of series) if (v <= current) below++;
  return (below / series.length) * 100;
}

async function fetchBinanceDaily(symbol: string, daysNeeded: number): Promise<DailyCandle[] | null> {
  const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];
  for (const host of hosts) {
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
      if (Array.isArray(older) && older.length > 0) combined = [...older, ...first];
    }
    return combined.map((k) => ({
      ts: Number(k[0]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
    }));
  }
  return null;
}

async function fetchCryptoCompareDaily(fsym: string, limit: number): Promise<DailyCandle[] | null> {
  const data = await fetchJsonWithTimeout<{
    Data?: { Data?: Array<{ time: number; high: number; low: number; close: number }> };
  }>(`https://min-api.cryptocompare.com/data/v2/histoday?fsym=${fsym}&tsym=USD&limit=${Math.min(limit, 2000)}`, 5000);
  const rows = data?.Data?.Data;
  if (!Array.isArray(rows) || rows.length < 30) return null;
  return rows.filter((r) => r.close > 0).map((r) => ({ ts: r.time * 1000, high: r.high, low: r.low, close: r.close }));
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

export async function fetchYahooViaProxy(ticker: string): Promise<DailyCandle[] | null> {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!baseUrl) return null;
  const data = await fetchJsonWithTimeout<{
    price?: number;
    highs?: number[];
    lows?: number[];
    closes?: number[];
  }>(`${baseUrl}/functions/v1/market-proxy?ticker=${encodeURIComponent(ticker)}&interval=1d&range=5y`, 5000, {
    headers: anonKey ? { apikey: anonKey } : undefined,
  });
  if (!data?.closes || data.closes.length < 15) return null;
  const len = data.closes.length;
  const now = Date.now();
  const out: DailyCandle[] = [];
  for (let i = 0; i < len; i++) {
    const close = Number(data.closes[i]);
    if (close > 0) {
      out.push({
        ts: now - (len - 1 - i) * 86400 * 1000,
        high: Number(data.highs?.[i]) || close,
        low: Number(data.lows?.[i]) || close,
        close,
      });
    }
  }
  return out.length >= 15 ? out : null;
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

async function fetchAaveArbitrumUsdcBorrowApyClient(): Promise<{
  apy: number | null;
  source: 'ONCHAIN_RPC' | 'DEFILLAMA_LIVE' | 'UNAVAILABLE';
}> {
  const rpcUrls = [
    'https://arb1.arbitrum.io/rpc',
    'https://arbitrum-one-rpc.publicnode.com',
  ];
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_call',
    params: [
      {
        to: '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
        data: '0x35ea6a75000000000000000000000000af88d065e77c8cc2239327c5edb3a432268e5831',
      },
      'latest',
    ],
  });

  for (const rpc of rpcUrls) {
    const rpcRes = await fetchJsonWithTimeout<{ result?: string }>(rpc, 4000, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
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
        // continue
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
  const poolsData = await fetchJsonWithTimeout<{ data?: LlamaPoolRow[] }>('https://yields.llama.fi/pools', 4500);
  const rows = poolsData?.data;
  if (Array.isArray(rows)) {
    const matches = rows.filter(
      (r) =>
        (r.project ?? '').toLowerCase() === 'aave-v3' &&
        (r.chain ?? '').toLowerCase() === 'arbitrum' &&
        (r.symbol ?? '').toUpperCase().startsWith('USDC'),
    );
    const exact = matches.find((m) => (m.symbol ?? '').toUpperCase() === 'USDC') ?? matches[0];
    const raw = exact?.apyBaseBorrow ?? exact?.apyBorrow ?? null;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < 200) {
      return { apy: Number(raw.toFixed(2)), source: 'DEFILLAMA_LIVE' };
    }
  }

  return { apy: null, source: 'UNAVAILABLE' };
}

function buildMetrics(
  symbol: AdvisorSymbol,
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
    for (const c of candles.slice(-730)) {
      const dayKey = Math.floor(c.ts / 86400000);
      const btcDay = btcMapByDay.get(dayKey) ?? btcMapByDay.get(dayKey - 1) ?? btcMapByDay.get(dayKey + 1);
      if (btcDay && btcDay > 0) ratioSeries.push(c.close / btcDay);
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
      const diffPct = Math.abs((spot - backupPriceUsd) / backupPriceUsd) * 100;
      if (diffPct > 10) {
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
    drawdown_from_ath_pct:
      closes.length >= 30
        ? Number(Math.max(0, (1 - closes[closes.length - 1] / Math.max(...closes)) * 100).toFixed(2))
        : null,
    rsi_14d: closes.length >= 15 ? rsiWilder(closes, 14) : null,
    s1_support_usd: candles ? weeklyPivotS1(candles) : null,
    source,
    sanity_ok: sanityOk,
    sanity_reason: sanityReason,
  };
}

const XSTOCK_MINTS = {
  MSTRx: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ',
  SPYx: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
  'BRK.Bx': 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x',
  GLDx: 'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re',
};

/**
 * Syncs live market data via Supabase Edge Function `sync-market-data`, falling back seamlessly
 * to direct live multi-source public APIs (Binance -> DefiLlama -> CoinGecko + Arbitrum RPC).
 * Zero mock data, zero hardcoded fallback prices.
 */
export async function syncLiveMarketData(params: {
  mstrBtcHoldings: number;
  mstrDilutedShares: number;
  activeSymbols?: AdvisorSymbol[];
}): Promise<MarketCache> {
  try {
    const { data, error } = await supabase.functions.invoke('sync-market-data', {
      body: {
        mstr_btc_holdings: params.mstrBtcHoldings,
        mstr_diluted_shares: params.mstrDilutedShares,
        active_symbols: params.activeSymbols ?? [],
      },
    });
    if (!error && data && typeof data === 'object' && 'btc_price_usd' in data && data.btc_price_usd) {
      const candidate = data as MarketCache;
      const assets = candidate.payload?.assets;
      // Only trust Edge response directly if core Trezor RWA prices are populated; otherwise enrich locally
      const rwaComplete =
        Boolean(assets?.sUSDS?.price_usd) &&
        Boolean(assets?.GLDx?.price_usd) &&
        Boolean(assets?.SPYx?.price_usd) &&
        Boolean(assets?.['BRK.Bx']?.price_usd);
      if (rwaComplete) {
        return candidate;
      }
    }
  } catch {
    // Fall through to direct live multi-source public APIs
  }

  const btcCandles =
    (await fetchBinanceDaily('BTCUSDT', 1800)) ??
    (await fetchCryptoCompareDaily('BTC', 1800));

  if (!btcCandles || btcCandles.length < 200) {
    throw new Error('Nepodarilo sa načítať živé historické dáta BTC z verejných API (Binance/CryptoCompare).');
  }

  const btcCloses = btcCandles.map((c) => c.close);
  const btcPriceUsd = btcCloses[btcCloses.length - 1];
  const btcMapByDay = new Map<number, number>();
  for (const c of btcCandles) btcMapByDay.set(Math.floor(c.ts / 86400000), c.close);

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

  const activeSet = new Set(params.activeSymbols ?? []);
  const needUni = activeSet.size === 0 || activeSet.has('UNI');
  const needNear = activeSet.size === 0 || activeSet.has('NEAR');
  const needBmnr = activeSet.size === 0 || activeSet.has('BMNR');

  const llamaCoinKeys = [
    'coingecko:bitcoin',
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
    needBmnr ? fetchYahooViaProxy('BMNR') : Promise.resolve(null),
    fetchYahooViaProxy('MSTR'),
    fetchYahooViaProxy('GLD'),
    fetchYahooViaProxy('SPY'),
    fetchYahooViaProxy('BRK-B'),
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
    fetchAaveArbitrumUsdcBorrowApyClient(),
  ]);

  const parsedFng = Number(fngRes?.data?.[0]?.value ?? NaN);
  const fearGreedIndex = Number.isFinite(parsedFng) ? Math.round(parsedFng) : null;

  let realizedPrice: number | null = null;
  if (Array.isArray(realizedRes) && realizedRes[0]?.realizedPrice !== undefined) {
    const p = Number(realizedRes[0].realizedPrice);
    if (Number.isFinite(p) && p > 1000) realizedPrice = p;
  } else if (realizedRes && !Array.isArray(realizedRes) && realizedRes.realizedPrice !== undefined) {
    const p = Number(realizedRes.realizedPrice);
    if (Number.isFinite(p) && p > 1000) realizedPrice = p;
  }
  const mvrvSource: 'ONCHAIN' | 'FALLBACK_200WSMA' = realizedPrice ? 'ONCHAIN' : 'FALLBACK_200WSMA';

  const wstEthSpot =
    llamaPrices['ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'] ??
    llamaPrices['coingecko:wrapped-steth'] ??
    cgPrices['wrapped-steth'] ??
    null;
  const ethSpot = llamaPrices['coingecko:ethereum'] ?? ethCandles?.[ethCandles.length - 1]?.close ?? null;
  const wstRatio = wstEthSpot && ethSpot && ethSpot > 0 ? wstEthSpot / ethSpot : null;
  const wstEthCandles =
    ethCandles && wstRatio
      ? ethCandles.map((c) => ({ ts: c.ts, high: c.high * wstRatio, low: c.low * wstRatio, close: c.close * wstRatio }))
      : null;

  const susdsSpot =
    llamaPrices['ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD'] ??
    llamaPrices['coingecko:susds'] ??
    cgPrices.susds ??
    null;

  const resolveRwaSpot = (
    candles: DailyCandle[] | null,
    mint: string | null,
    cgId: string,
    yahooLabel: string,
  ): { spot: number | null; source: string; backup: number | null } => {
    const llamaMint = mint ? llamaPrices[`solana:${mint}`] ?? null : null;
    const llamaCg = llamaPrices[`coingecko:${cgId}`] ?? null;
    const cg = cgPrices[cgId] ?? null;
    if (candles && candles.length > 0) {
      return { spot: candles[candles.length - 1].close, source: yahooLabel, backup: llamaMint ?? llamaCg ?? cg };
    }
    if (llamaMint) return { spot: llamaMint, source: 'DefiLlama (Solana xStock)', backup: cg };
    if (llamaCg) return { spot: llamaCg, source: 'DefiLlama (xStock)', backup: cg };
    if (cg) return { spot: cg, source: 'CoinGecko (xStock)', backup: null };
    return { spot: null, source: yahooLabel, backup: null };
  };

  const mstrResolved = resolveRwaSpot(mstrCandles, XSTOCK_MINTS.MSTRx, 'microstrategy-xstock', 'Yahoo Finance (MSTR)');
  const spyResolved = resolveRwaSpot(spyCandles, XSTOCK_MINTS.SPYx, 'sp500-xstock', 'Yahoo Finance (SPY)');
  const brkResolved = resolveRwaSpot(brkCandles, XSTOCK_MINTS['BRK.Bx'], 'berkshire-hathaway-xstock', 'Yahoo Finance (BRK-B)');
  const gldResolved = resolveRwaSpot(gldCandles, XSTOCK_MINTS.GLDx, 'gold-xstock', 'Yahoo Finance (GLD)');
  const bmnrResolved = resolveRwaSpot(bmnrCandles, null, 'bitmine-xstock', 'Yahoo Finance (BMNR)');

  const assets: Record<AdvisorSymbol, AssetMarketMetrics> = {
    BTC: buildMetrics('BTC', btcCandles, btcMapByDay, btcPriceUsd, 'Binance Vision', llamaPrices['coingecko:bitcoin'] ?? cgPrices.bitcoin),
    MSTRx: buildMetrics(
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
    wstETH: buildMetrics('wstETH', wstEthCandles, btcMapByDay, btcPriceUsd, 'DefiLlama + ETH', cgPrices['wrapped-steth'], wstEthSpot),
    SOL: buildMetrics('SOL', solCandles, btcMapByDay, btcPriceUsd, solCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:solana'] ?? cgPrices.solana),
    AAVE: buildMetrics('AAVE', aaveCandles, btcMapByDay, btcPriceUsd, aaveCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:aave'] ?? cgPrices.aave),
    LINK: buildMetrics('LINK', linkCandles, btcMapByDay, btcPriceUsd, linkCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:chainlink'] ?? cgPrices.chainlink),
    HYPE: buildMetrics(
      'HYPE',
      hypeCandles,
      btcMapByDay,
      btcPriceUsd,
      hypeCandles ? 'Hyperliquid (HyperCore)' : 'DefiLlama/CoinGecko',
      llamaPrices['coingecko:hyperliquid'] ?? cgPrices.hyperliquid,
      llamaPrices['coingecko:hyperliquid'] ?? cgPrices.hyperliquid ?? undefined,
    ),
    PENDLE: buildMetrics('PENDLE', pendleCandles, btcMapByDay, btcPriceUsd, pendleCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:pendle'] ?? cgPrices.pendle),
    RENDER: buildMetrics('RENDER', renderCandles, btcMapByDay, btcPriceUsd, renderCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:render-token'] ?? cgPrices['render-token']),
    UNI: buildMetrics('UNI', uniCandles, btcMapByDay, btcPriceUsd, uniCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:uniswap'] ?? cgPrices.uniswap),
    NEAR: buildMetrics('NEAR', nearCandles, btcMapByDay, btcPriceUsd, nearCandles ? 'Binance Vision' : 'DefiLlama/CoinGecko', llamaPrices['coingecko:near'] ?? cgPrices.near),
    BMNR: buildMetrics(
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
    sUSDS: buildMetrics(
      'sUSDS',
      susdsSpot ? [{ ts: Date.now(), high: susdsSpot, low: susdsSpot, close: susdsSpot }] : null,
      btcMapByDay,
      btcPriceUsd,
      'DefiLlama (sUSDS)',
      cgPrices.susds ?? susdsSpot,
      susdsSpot,
    ),
    GLDx: buildMetrics(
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
    SPYx: buildMetrics(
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
    'BRK.Bx': buildMetrics(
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
    mstrSpot && mstrSpot > 0 && btcPriceUsd > 0 && params.mstrBtcHoldings > 0 && params.mstrDilutedShares > 0
      ? (mstrSpot * params.mstrDilutedShares) / (params.mstrBtcHoldings * btcPriceUsd)
      : null;

  const optionalSymbols = new Set<AdvisorSymbol>(['UNI', 'NEAR', 'BMNR']);
  const sanityWarnings: string[] = [];
  const sources: Record<string, string> = {};
  let fetchedCount = 0;
  let totalActiveCount = 0;
  let criticalAnomaly = false;

  for (const m of Object.values(assets)) {
    if (m.price_usd && m.price_usd > 0) sources[m.symbol] = m.source;
    if (optionalSymbols.has(m.symbol) && !activeSet.has(m.symbol)) continue;
    totalActiveCount++;
    if (m.price_usd && m.price_usd > 0) fetchedCount++;
    if (!m.sanity_ok && m.sanity_reason) {
      sanityWarnings.push(`${m.symbol}: ${m.sanity_reason}`);
      if (m.sanity_reason.includes('Anomália >50 %')) criticalAnomaly = true;
    }
  }
  if (fearGreedIndex === null) {
    sanityWarnings.push('Fear & Greed Index dočasne nedostupný (Alternative.me).');
  }

  const coreCriticalBroken = !assets.BTC.sanity_ok || fetchedCount < Math.ceil(totalActiveCount * 0.5) || criticalAnomaly;
  const nowIso = new Date().toISOString();

  return {
    id: 'latest',
    updated_at: nowIso,
    fetched_at: nowIso,
    btc_price_usd: btcPriceUsd,
    btc_200w_sma: btc200wSma,
    btc_50w_sma: btc50wSma,
    btc_200d_sma: btc200dSma,
    btc_50d_ema: btc50dEma,
    btc_weekly_rsi: btcWeeklyRsi,
    btc_realized_price: realizedPrice ?? btc200wSma,
    mvrv_source: mvrvSource,
    fear_greed_index: fearGreedIndex,
    mstr_mnav: mstrMnav,
    aave_usdc_borrow_apy: aaveBorrowRes.apy,
    aave_apy_source: aaveBorrowRes.source,
    nasdaq_open: isUsEquityMarketOpen(),
    sanity_status: coreCriticalBroken ? 'VERIFY_DATA' : 'OK',
    sanity_warnings: sanityWarnings,
    diagnostics: {
      sources,
      fetched_count: fetchedCount,
      total_count: totalActiveCount,
      warnings: sanityWarnings,
      aave_apy_source: aaveBorrowRes.source,
    },
    payload: {
      assets,
      btc_ratio_200w_series: ratio200wSeries,
      btc_rsi_4y_series: rsi4ySeries,
      mstr_btc_holdings: params.mstrBtcHoldings,
      mstr_diluted_shares: params.mstrDilutedShares,
    },
  };
}

/**
 * Phase 4.6: Runs Protocol Exploit Sentinel via Edge Function `run-security-sentinel`,
 * falling back to live DefiLlama public endpoints (zero mock data).
 */
export async function syncSecuritySentinel(
  previousAlerts: ProtocolAlertRow[] = [],
): Promise<ProtocolAlertRow[]> {
  try {
    const { data, error } = await supabase.functions.invoke('run-security-sentinel', { body: {} });
    if (!error && data && Array.isArray((data as { alerts?: unknown }).alerts) && (data as { alerts: ProtocolAlertRow[] }).alerts.length > 0) {
      return summarizeSentinelAlerts((data as { alerts: ProtocolAlertRow[] }).alerts).alerts;
    }
  } catch {
    // Fallback to direct live DefiLlama checks
  }

  const checkedAt = new Date().toISOString();
  const prevMap = new Map<string, ProtocolAlertRow>();
  for (const a of previousAlerts) {
    const k = normalizeSentinelProtocolKey(a.protocol_key);
    if (k) prevMap.set(k, a);
  }
  const parseTvl = (raw: string | null): number | null => {
    if (!raw) return null;
    const n = Number(raw.trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  const ARB_WBTC = 'arbitrum:0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f';
  const ETH_SUSDS = 'ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD';
  const CG_BTC = 'coingecko:bitcoin';

  const [aaveRaw, lidoRaw, skyRaw, pendleRaw, prices] = await Promise.all([
    fetchTextWithTimeout('https://api.llama.fi/tvl/aave-v3', 4000),
    fetchTextWithTimeout('https://api.llama.fi/tvl/lido', 4000),
    fetchTextWithTimeout('https://api.llama.fi/tvl/sky-lending', 4000).then((v) => v ?? fetchTextWithTimeout('https://api.llama.fi/tvl/makerdao', 4000)),
    fetchTextWithTimeout('https://api.llama.fi/tvl/pendle', 4000),
    fetchDefiLlamaPrices([ARB_WBTC, ETH_SUSDS, CG_BTC]),
  ]);

  const aaveAlert = evaluateProtocolTvl({
    protocolKey: 'aave-v3-arbitrum',
    protocolLabel: 'Aave V3',
    currentTvlUsd: parseTvl(aaveRaw),
    prevTvl24hUsd: prevMap.get('aave-v3-arbitrum')?.tvl_usd ?? null,
    checkedAt,
  });
  const skyTvlAlert = evaluateProtocolTvl({
    protocolKey: 'sky-susds',
    protocolLabel: 'Sky / sUSDS',
    currentTvlUsd: parseTvl(skyRaw),
    prevTvl24hUsd: prevMap.get('sky-susds')?.tvl_usd ?? null,
    checkedAt,
  });
  const skyPegAlert = evaluateSusdsPeg({
    susdsPriceUsd: prices[ETH_SUSDS] ?? null,
    prevSusds24hUsd: prevMap.get('sky-susds')?.peg_price_usd ?? null,
    checkedAt,
  });
  const skyAlert = mergeSkySusdsAlerts(skyTvlAlert, skyPegAlert);

  const lidoAlert = evaluateProtocolTvl({
    protocolKey: 'lido-wsteth',
    protocolLabel: 'Lido (wstETH)',
    currentTvlUsd: parseTvl(lidoRaw),
    prevTvl24hUsd: prevMap.get('lido-wsteth')?.tvl_usd ?? null,
    checkedAt,
  });
  const pendleAlert = evaluateProtocolTvl({
    protocolKey: 'pendle',
    protocolLabel: 'Pendle',
    currentTvlUsd: parseTvl(pendleRaw),
    prevTvl24hUsd: prevMap.get('pendle')?.tvl_usd ?? null,
    checkedAt,
  });
  const wbtcAlert = evaluateWbtcPeg({
    wbtcPriceUsd: prices[ARB_WBTC] ?? null,
    btcPriceUsd: prices[CG_BTC] ?? null,
    checkedAt,
  });

  return [aaveAlert, skyAlert, lidoAlert, pendleAlert, wbtcAlert];
}

export interface TelegramTriggerResponse {
  configured: boolean;
  status: string;
  message_sk?: string;
  sent_count?: number;
}

export async function triggerTelegramAlert(
  mode: 'TEST' | 'EVALUATE_AND_SEND',
): Promise<TelegramTriggerResponse> {
  try {
    const { data, error } = await supabase.functions.invoke('send-telegram-alert', {
      body: { mode },
    });
    if (error) {
      return {
        configured: false,
        status: 'UNAVAILABLE',
        message_sk:
          'Edge Function `send-telegram-alert` nie je zatiaľ nasadená alebo chýbajú Supabase Secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).',
      };
    }
    return data as TelegramTriggerResponse;
  } catch {
    return {
      configured: false,
      status: 'UNAVAILABLE',
      message_sk:
        'Telegram brána je nedostupná — over nasadenie Edge Function a Supabase Secrets.',
    };
  }
}

export interface AiBriefingCallResponse {
  configured: boolean;
  quotaExceeded?: boolean;
  error?: string;
  briefing?: AiBriefingRow;
  macro_shield_active?: boolean;
  macro_shield_reasons?: string[];
  macro_shield_guidance_sk?: string;
  sanitized_headlines?: SanitizedHeadlineItem[];
  news_source_status?: 'OK' | 'UNAVAILABLE';
  quota?: {
    allowed: boolean;
    used: number;
    remaining: number;
    limit: number;
  };
}

export async function invokeGenerateAiBriefing(params: {
  activeSymbols: AdvisorSymbol[];
  deterministicSnapshot: Record<string, unknown>;
}): Promise<AiBriefingCallResponse> {
  try {
    const { data, error } = await supabase.functions.invoke('generate-ai-briefing', {
      body: {
        active_symbols: params.activeSymbols,
        deterministic_snapshot: params.deterministicSnapshot,
      },
    });
    if (error) {
      const msg = error.message || 'Chyba volania AI brífingu';
      const is429 = msg.includes('429') || msg.toLowerCase().includes('limit');
      return {
        configured: false,
        quotaExceeded: is429,
        error: is429
          ? 'Denný limit 5 AI brífingov bol vyčerpaný — skús znova po uvoľnení 24h okna.'
          : msg,
      };
    }
    return data as AiBriefingCallResponse;
  } catch (err) {
    return {
      configured: false,
      error: err instanceof Error ? err.message : 'Chyba spojenia s AI brífingom',
    };
  }
}
