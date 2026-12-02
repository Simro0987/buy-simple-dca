import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

interface DailyCandle {
  ts: number; // ms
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

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000, init?: RequestInit): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'BTC-Cycle-Advisor/1.0',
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
        6500,
      );
      if (!Array.isArray(first) || first.length < 30) continue;
      let combined = first;
      if (daysNeeded > 1000 && first.length === 1000) {
        const earliestTs = Number(first[0][0]);
        const secondLimit = Math.min(1000, daysNeeded - 1000);
        const older = await fetchJsonWithTimeout<unknown[][]>(
          `${host}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${secondLimit}&endTime=${earliestTs - 1}`,
          6500,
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
  }>(`https://min-api.cryptocompare.com/data/v2/histoday?fsym=${fsym}&tsym=USD&limit=${Math.min(limit, 2000)}`, 6500);
  const rows = data?.Data?.Data;
  if (!Array.isArray(rows) || rows.length < 30) return null;
  return rows
    .filter((r) => r.close > 0)
    .map((r) => ({ ts: r.time * 1000, high: r.high, low: r.low, close: r.close }));
}

async function fetchYahooDaily(ticker: string): Promise<DailyCandle[] | null> {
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
  }>(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1d`, 6500);
  const res = data?.chart?.result?.[0];
  const ts = res?.timestamp ?? [];
  const quote = res?.indicators?.quote?.[0];
  if (!ts.length || !quote?.close) return null;
  const out: DailyCandle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const close = quote.close[i];
    if (typeof close === 'number' && Number.isFinite(close) && close > 0) {
      const high = typeof quote.high?.[i] === 'number' && quote.high[i]! > 0 ? quote.high[i]! : close;
      const low = typeof quote.low?.[i] === 'number' && quote.low[i]! > 0 ? quote.low[i]! : close;
      out.push({ ts: ts[i] * 1000, high, low, close });
    }
  }
  return out.length >= 15 ? out : null;
}

async function fetchDefiLlamaPrices(coins: string[]): Promise<Record<string, number>> {
  const res = await fetchJsonWithTimeout<{ coins?: Record<string, { price?: number }> }>(
    `https://coins.llama.fi/prices/current/${coins.join(',')}`,
    5500,
  );
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(res?.coins ?? {})) {
    if (typeof v?.price === 'number' && v.price > 0) out[k] = v.price;
  }
  return out;
}

async function fetchHyperliquidHypeDaily(): Promise<DailyCandle[] | null> {
  const now = Date.now();
  const startTime = now - 730 * 86400 * 1000;
  const res = await fetchJsonWithTimeout<Array<{ t: number; h: string; l: string; c: string }>>(
    'https://api.hyperliquid.xyz/info',
    6000,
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
): AssetMarketMetrics {
  const spot = overrideSpotUsd && overrideSpotUsd > 0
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

  // Build ALT/BTC daily series up to 730 days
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
  const sma20w = ratioSeries.length >= 140 ? computeSma(ratioSeries, 140) : computeSma(ratioSeries, Math.min(ratioSeries.length, 60));
  const last90 = ratioSeries.slice(-90);
  const low90d = last90.length >= 10 ? Math.min(...last90) : null;

  // Sanity check: > +-50% 24h move must be confirmed by backup API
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    let mstrBtcHoldings = 580955;
    let mstrDilutedShares = 305000000;
    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (typeof body?.mstr_btc_holdings === 'number' && body.mstr_btc_holdings > 0) {
          mstrBtcHoldings = body.mstr_btc_holdings;
        }
        if (typeof body?.mstr_diluted_shares === 'number' && body.mstr_diluted_shares > 0) {
          mstrDilutedShares = body.mstr_diluted_shares;
        }
      } catch {
        // empty body is fine
      }
    }

    // 1. Fetch BTC >= 4.5Y daily history (1800 days)
    const btcCandles =
      (await fetchBinanceDaily('BTCUSDT', 1800)) ??
      (await fetchCryptoCompareDaily('BTC', 1800));

    if (!btcCandles || btcCandles.length < 200) {
      return new Response(
        JSON.stringify({
          error: 'Nepodarilo sa načítať historické dáta BTC z verejných API.',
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

    // 4-year rolling series for Cycle Engine percentiles (208 weeks)
    const ratio200wSeries: number[] = [];
    for (let i = Math.max(200, btcWeeklyCloses.length - 208); i < btcWeeklyCloses.length; i++) {
      const smaAtI = computeSma(btcWeeklyCloses.slice(0, i + 1), 200);
      if (smaAtI && smaAtI > 0) {
        ratio200wSeries.push(btcWeeklyCloses[i] / smaAtI);
      }
    }
    const rsi4ySeries = weeklyRsiSeries.slice(-208);

    // 2. Fetch parallel live datasets: altcoins, stocks/gold, DefiLlama backups, F&G, Realized Price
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
      fetchYahooDaily('MSTR'),
      fetchYahooDaily('GLD'),
      fetchYahooDaily('SPY'),
      fetchYahooDaily('BRK-B'),
      fetchDefiLlamaPrices([
        'coingecko:bitcoin',
        'coingecko:ethereum',
        'ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', // wstETH
        'coingecko:solana',
        'coingecko:aave',
        'coingecko:chainlink',
        'coingecko:hyperliquid',
        'coingecko:pendle',
        'coingecko:render-token',
        'ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD', // sUSDS
      ]),
      fetchJsonWithTimeout<{ data?: Array<{ value?: string }> }>('https://api.alternative.me/fng/?limit=1', 4500),
      fetchJsonWithTimeout<Array<{ realizedPrice?: string | number }> | { realizedPrice?: string | number }>(
        'https://bitcoin-data.com/v1/realized-price/1',
        4000,
      ),
    ]);

    const fearGreedIndex = Number(fngRes?.data?.[0]?.value ?? NaN);
    const validFng = Number.isFinite(fearGreedIndex) ? Math.round(fearGreedIndex) : null;

    // Parse Realized Price with automatic 200W SMA fallback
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

    // wstETH: scale ETH daily candles by live wstETH/ETH ratio so 2Y ratio & ATR are accurate
    const wstEthSpot = llamaPrices['ethereum:0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0'] ?? null;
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

    const susdsSpot = llamaPrices['ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD'] ?? null;

    const assets: Record<string, AssetMarketMetrics> = {
      BTC: buildAssetMetrics('BTC', btcCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:bitcoin']),
      MSTRx: buildAssetMetrics('MSTRx', mstrCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (MSTR)'),
      wstETH: buildAssetMetrics('wstETH', wstEthCandles, btcMapByDay, btcPriceUsd, 'DefiLlama + ETH', wstEthSpot, wstEthSpot),
      SOL: buildAssetMetrics('SOL', solCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:solana']),
      AAVE: buildAssetMetrics('AAVE', aaveCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:aave']),
      LINK: buildAssetMetrics('LINK', linkCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:chainlink']),
      HYPE: buildAssetMetrics('HYPE', hypeCandles, btcMapByDay, btcPriceUsd, 'Hyperliquid + DefiLlama', llamaPrices['coingecko:hyperliquid'], llamaPrices['coingecko:hyperliquid'] ?? undefined),
      PENDLE: buildAssetMetrics('PENDLE', pendleCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:pendle']),
      RENDER: buildAssetMetrics('RENDER', renderCandles, btcMapByDay, btcPriceUsd, 'Binance/CryptoCompare', llamaPrices['coingecko:render-token']),
      sUSDS: buildAssetMetrics('sUSDS', susdsSpot ? [{ ts: Date.now(), high: susdsSpot, low: susdsSpot, close: susdsSpot }] : null, btcMapByDay, btcPriceUsd, 'DefiLlama (sUSDS)', susdsSpot, susdsSpot),
      GLDx: buildAssetMetrics('GLDx', gldCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (GLD)'),
      SPYx: buildAssetMetrics('SPYx', spyCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (SPY)'),
      'BRK.Bx': buildAssetMetrics('BRK.Bx', brkCandles, btcMapByDay, btcPriceUsd, 'Yahoo Finance (BRK-B)'),
    };

    const mstrSpot = assets.MSTRx.price_usd;
    const mstrMnav =
      mstrSpot && mstrSpot > 0 && btcPriceUsd > 0 && mstrBtcHoldings > 0 && mstrDilutedShares > 0
        ? (mstrSpot * mstrDilutedShares) / (mstrBtcHoldings * btcPriceUsd)
        : null;

    const sanityWarnings: string[] = [];
    for (const metric of Object.values(assets)) {
      if (!metric.sanity_ok && metric.sanity_reason) {
        sanityWarnings.push(`${metric.symbol}: ${metric.sanity_reason}`);
      }
    }
    if (validFng === null) {
      sanityWarnings.push('Fear & Greed Index dočasne nedostupný (Alternative.me).');
    }

    const coreCriticalBroken = !assets.BTC.sanity_ok;
    const sanityStatus: 'OK' | 'STALE' | 'VERIFY_DATA' = coreCriticalBroken
      ? 'VERIFY_DATA'
      : sanityWarnings.length > 0
        ? 'VERIFY_DATA'
        : 'OK';

    const nowIso = new Date().toISOString();
    const nasdaqOpen = isUsEquityMarketOpen();

    const cacheRow = {
      id: 'latest',
      updated_at: nowIso,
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

    // Persist to Supabase market_cache if service role key is configured
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (supabaseUrl && serviceRoleKey) {
      try {
        const admin = createClient(supabaseUrl, serviceRoleKey);
        await admin.from('market_cache').upsert(cacheRow, { onConflict: 'id' });
      } catch {
        // Non-fatal if table migration not yet pushed
      }
    }

    return new Response(JSON.stringify(cacheRow), {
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
