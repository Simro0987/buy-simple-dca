import { supabase } from '@/integrations/supabase/client';
import type { AdvisorSymbol, AssetMarketMetrics, MarketCache } from '@/lib/advisorAssets';
import { isUsEquityMarketOpen } from '@/lib/cycleEngine';

export const STALE_CACHE_HOURS = 12;

interface DailyCandle {
  ts: number;
  high: number;
  low: number;
  close: number;
}

export function isMarketCacheStale(cache: MarketCache | null, now = new Date()): boolean {
  if (!cache?.updated_at) return true;
  const ts = new Date(cache.updated_at).getTime();
  if (Number.isNaN(ts)) return true;
  return now.getTime() - ts > STALE_CACHE_HOURS * 3600 * 1000;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6500, init?: RequestInit): Promise<T | null> {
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
  const firstLimit = Math.min(1000, daysNeeded);
  const first = await fetchJsonWithTimeout<unknown[][]>(
    `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d&limit=${firstLimit}`,
    7000,
  );
  if (!Array.isArray(first) || first.length < 30) return null;
  let combined = first;
  if (daysNeeded > 1000 && first.length === 1000) {
    const earliestTs = Number(first[0][0]);
    const secondLimit = Math.min(1000, daysNeeded - 1000);
    const older = await fetchJsonWithTimeout<unknown[][]>(
      `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d&limit=${secondLimit}&endTime=${earliestTs - 1}`,
      7000,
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

async function fetchCryptoCompareDaily(fsym: string, limit: number): Promise<DailyCandle[] | null> {
  const data = await fetchJsonWithTimeout<{
    Data?: { Data?: Array<{ time: number; high: number; low: number; close: number }> };
  }>(`https://min-api.cryptocompare.com/data/v2/histoday?fsym=${fsym}&tsym=USD&limit=${Math.min(limit, 2000)}`, 7000);
  const rows = data?.Data?.Data;
  if (!Array.isArray(rows) || rows.length < 30) return null;
  return rows.filter((r) => r.close > 0).map((r) => ({ ts: r.time * 1000, high: r.high, low: r.low, close: r.close }));
}

async function fetchHyperliquidHypeDaily(): Promise<DailyCandle[] | null> {
  const now = Date.now();
  const startTime = now - 730 * 86400 * 1000;
  const res = await fetchJsonWithTimeout<Array<{ t: number; h: string; l: string; c: string }>>(
    'https://api.hyperliquid.xyz/info',
    6500,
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

async function fetchYahooViaProxy(ticker: string): Promise<DailyCandle[] | null> {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!baseUrl) return null;
  const data = await fetchJsonWithTimeout<{
    price?: number;
    highs?: number[];
    lows?: number[];
    closes?: number[];
  }>(`${baseUrl}/functions/v1/market-proxy?ticker=${encodeURIComponent(ticker)}&interval=1d&range=5y`, 7000, {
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
    6000,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res?.coins ?? {})) {
    if (typeof v?.price === 'number' && v.price > 0) out[k] = v.price;
  }
  return out;
}

function buildMetrics(
  symbol: AdvisorSymbol,
  candles: DailyCandle[] | null,
  btcMapByDay: Map<number, number>,
  btcPriceUsd: number,
  source: string,
  backupPriceUsd?: number | null,
  overrideSpotUsd?: number | null,
): AssetMarketMetrics {
  const spot =
    overrideSpotUsd && overrideSpotUsd > 0
      ? overrideSpotUsd
      : candles && candles.length > 0
        ? candles[candles.length - 1].close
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
      sanity_reason: `Chýba alebo je nulová cena pre ${symbol}`,
    };
  }

  const closes = candles ? candles.map((c) => c.close) : [];
  const prev1 = closes.length >= 2 ? closes[closes.length - 2] : null;
  const prev7 = closes.length >= 8 ? closes[closes.length - 8] : null;
  const change24h = prev1 && prev1 > 0 ? ((spot - prev1) / prev1) * 100 : null;
  const change7d = prev7 && prev7 > 0 ? ((spot - prev7) / prev7) * 100 : null;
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
    source,
    sanity_ok: sanityOk,
    sanity_reason: sanityReason,
  };
}

/**
 * Syncs live market data: tries server-side Supabase Edge Function `sync-market-data` first,
 * and falls back cleanly to direct live public APIs + `market-proxy` (zero mock data).
 */
export async function syncLiveMarketData(params: {
  mstrBtcHoldings: number;
  mstrDilutedShares: number;
}): Promise<MarketCache> {
  // 1. Try server-side Edge Function `sync-market-data`
  try {
    const { data, error } = await supabase.functions.invoke('sync-market-data', {
      body: {
        mstr_btc_holdings: params.mstrBtcHoldings,
        mstr_diluted_shares: params.mstrDilutedShares,
      },
    });
    if (!error && data && typeof data === 'object' && 'btc_price_usd' in data && data.btc_price_usd) {
      return data as MarketCache;
    }
  } catch {
    // Fall through to direct live public APIs
  }

  // 2. Direct live public APIs fallback (zero mock data)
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

  const [
    ethCandles,
    solCandles,
    aaveCandles,
    linkCandles,
    pendleCandles,
    renderCandles,
    hypeCandles,
    mstrCandles,
    gldCandles,
    spyCandles,
    brkCandles,
    llamaPrices,
    fngRes,
    realizedRes,
  ] = await Promise.all([
    fetchBinanceDaily('ETHUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('ETH', 740)),
    fetchBinanceDaily('SOLUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('SOL', 740)),
    fetchBinanceDaily('AAVEUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('AAVE', 740)),
    fetchBinanceDaily('LINKUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('LINK', 740)),
    fetchBinanceDaily('PENDLEUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('PENDLE', 740)),
    fetchBinanceDaily('RENDERUSDT', 740).then((r) => r ?? fetchCryptoCompareDaily('RENDER', 740)),
    fetchHyperliquidHypeDaily(),
    fetchYahooViaProxy('MSTR'),
    fetchYahooViaProxy('GLD'),
    fetchYahooViaProxy('SPY'),
    fetchYahooViaProxy('BRK-B'),
    fetchDefiLlamaPrices([
      'coingecko:bitcoin',
      'coingecko:ethereum',
      'ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0',
      'coingecko:solana',
      'coingecko:aave',
      'coingecko:chainlink',
      'coingecko:hyperliquid',
      'coingecko:pendle',
      'coingecko:render-token',
      'ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD',
    ]),
    fetchJsonWithTimeout<{ data?: Array<{ value?: string }> }>('https://api.alternative.me/fng/?limit=1', 4500),
    fetchJsonWithTimeout<Array<{ realizedPrice?: string | number }> | { realizedPrice?: string | number }>(
      'https://bitcoin-data.com/v1/realized-price/1',
      4000,
    ),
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

  const wstEthSpot = llamaPrices['ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'] ?? null;
  const ethSpot = llamaPrices['coingecko:ethereum'] ?? ethCandles?.[ethCandles.length - 1]?.close ?? null;
  const wstRatio = wstEthSpot && ethSpot && ethSpot > 0 ? wstEthSpot / ethSpot : null;
  const wstEthCandles =
    ethCandles && wstRatio
      ? ethCandles.map((c) => ({ ts: c.ts, high: c.high * wstRatio, low: c.low * wstRatio, close: c.close * wstRatio }))
      : null;

  const susdsSpot = llamaPrices['ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD'] ?? null;

  const assets: Record<AdvisorSymbol, AssetMarketMetrics> = {
    BTC: buildMetrics('BTC', btcCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:bitcoin']),
    MSTRx: buildMetrics('MSTRx', mstrCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (MSTR)'),
    wstETH: buildMetrics('wstETH', wstEthCandles, btcMapByDay, btcPriceUsd, 'DefiLlama + ETH', wstEthSpot, wstEthSpot),
    SOL: buildMetrics('SOL', solCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:solana']),
    AAVE: buildMetrics('AAVE', aaveCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:aave']),
    LINK: buildMetrics('LINK', linkCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:chainlink']),
    HYPE: buildMetrics('HYPE', hypeCandles, btcMapByDay, btcPriceUsd, 'Hyperliquid + DefiLlama', llamaPrices['coingecko:hyperliquid'], llamaPrices['coingecko:hyperliquid'] ?? undefined),
    PENDLE: buildMetrics('PENDLE', pendleCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:pendle']),
    RENDER: buildMetrics('RENDER', renderCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:render-token']),
    sUSDS: buildMetrics('sUSDS', susdsSpot ? [{ ts: Date.now(), high: susdsSpot, low: susdsSpot, close: susdsSpot }] : null, btcMapByDay, btcPriceUsd, 'DefiLlama (sUSDS)', susdsSpot, susdsSpot),
    GLDx: buildMetrics('GLDx', gldCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (GLD)'),
    SPYx: buildMetrics('SPYx', spyCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (SPY)'),
    'BRK.Bx': buildMetrics('BRK.Bx', brkCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (BRK-B)'),
  };

  const mstrSpot = assets.MSTRx.price_usd;
  const mstrMnav =
    mstrSpot && mstrSpot > 0 && btcPriceUsd > 0 && params.mstrBtcHoldings > 0 && params.mstrDilutedShares > 0
      ? (mstrSpot * params.mstrDilutedShares) / (params.mstrBtcHoldings * btcPriceUsd)
      : null;

  const sanityWarnings: string[] = [];
  for (const m of Object.values(assets)) {
    if (!m.sanity_ok && m.sanity_reason) sanityWarnings.push(`${m.symbol}: ${m.sanity_reason}`);
  }
  if (fearGreedIndex === null) {
    sanityWarnings.push('Fear & Greed Index dočasne nedostupný (Alternative.me).');
  }

  return {
    id: 'latest',
    updated_at: new Date().toISOString(),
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
    nasdaq_open: isUsEquityMarketOpen(),
    sanity_status: !assets.BTC.sanity_ok || sanityWarnings.length > 0 ? 'VERIFY_DATA' : 'OK',
    sanity_warnings: sanityWarnings,
    payload: {
      assets,
      btc_ratio_200w_series: ratio200wSeries,
      btc_rsi_4y_series: rsi4ySeries,
      mstr_btc_holdings: params.mstrBtcHoldings,
      mstr_diluted_shares: params.mstrDilutedShares,
    },
  };
}
