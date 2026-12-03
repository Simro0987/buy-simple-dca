import { supabase } from '@/integrations/supabase/client';
import { evaluateMacroShield, sanitizeHeadline } from '@/lib/briefingSanitizer';

export type NewsRadarCategory = 'ALL' | 'BTC_MACRO' | 'ARBITRUM_DEFI' | 'SOLANA_RWA';

export interface NewsRadarItem {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  categories: Exclude<NewsRadarCategory, 'ALL'>[];
  isMacro: boolean;
  injectionStripped: boolean;
}

export interface NewsRadarResponse {
  items: NewsRadarItem[];
  fetchedAt: string;
  macroShieldActive: boolean;
  macroReasons: string[];
  sourceStatus: 'OK' | 'UNAVAILABLE';
}

const MACRO_HIGHLIGHT_RX =
  /\b(fomc|cpi|nfp|fed|federal reserve|powell|etf|ppi|pce|ecb|rate cut|rate hike|interest rate|inflation|treasury)\b/i;

const ARBITRUM_DEFI_RX =
  /\b(arbitrum|aave|defi|lido|wsteth|pendle|uniswap|uni|chainlink|link|sky|usds|susds|ethereum|eth|l2|rollup|wbtc)\b/i;

const SOLANA_RWA_RX =
  /\b(solana|sol|rwa|tokenized|mstr|microstrategy|strategy|gold|gld|sp500|s&p 500|berkshire|jupiter|render|xstock|bmnr)\b/i;

const BTC_MACRO_RX = /\b(bitcoin|btc|halving|satoshi|lightning|etf|fomc|cpi|nfp|fed|powell|macro|inflation|treasury)\b/i;

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function categorizeNewsHeadline(title: string): {
  categories: Exclude<NewsRadarCategory, 'ALL'>[];
  isMacro: boolean;
} {
  const isMacro = MACRO_HIGHLIGHT_RX.test(title);
  const cats: Exclude<NewsRadarCategory, 'ALL'>[] = [];
  if (BTC_MACRO_RX.test(title) || isMacro) cats.push('BTC_MACRO');
  if (ARBITRUM_DEFI_RX.test(title)) cats.push('ARBITRUM_DEFI');
  if (SOLANA_RWA_RX.test(title)) cats.push('SOLANA_RWA');
  if (cats.length === 0) cats.push('BTC_MACRO');
  return { categories: cats, isMacro };
}

export function formatRelativeTimeSk(isoDate: string | null, nowMs = Date.now()): string {
  if (!isoDate) return 'nedávno';
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return 'nedávno';
  const diffMin = Math.max(0, Math.round((nowMs - ts) / 60000));
  if (diffMin < 2) return 'práve teraz';
  if (diffMin < 60) return `pred ${diffMin} min`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `pred ${diffHours} hod`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return 'včera';
  return `pred ${diffDays} dňami`;
}

export function filterAndSanitizeNewsRadar(
  rawItems: Array<{ title: string; url: string; source: string; publishedAt?: string | null }>,
  maxItems = 24,
): NewsRadarResponse {
  const seen = new Set<string>();
  const items: NewsRadarItem[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    if (items.length >= maxItems) break;
    const raw = rawItems[i];
    const { cleanText, injectionStripped } = sanitizeHeadline(raw.title);
    if (cleanText.length < 10) continue;
    if (!isSafeExternalHttpUrl(raw.url)) continue;

    const dedupKey = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 36);
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const { categories, isMacro } = categorizeNewsHeadline(cleanText);
    items.push({
      id: `news-${dedupKey.slice(0, 14)}-${i}`,
      title: cleanText,
      url: raw.url,
      source: sanitizeHeadline(raw.source || 'RSS').cleanText || 'RSS',
      publishedAt: raw.publishedAt ?? null,
      categories,
      isMacro,
      injectionStripped,
    });
  }

  // Sort newest first, bubbling fresh macro news nicely
  items.sort((a, b) => {
    const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return tb - ta;
  });

  const shield = evaluateMacroShield(items);
  return {
    items,
    fetchedAt: new Date().toISOString(),
    macroShieldActive: shield.macroShieldActive,
    macroReasons: shield.reasons,
    sourceStatus: items.length > 0 ? 'OK' : 'UNAVAILABLE',
  };
}

export function filterNewsByCategory(
  items: readonly NewsRadarItem[],
  category: NewsRadarCategory,
  limit = 8,
): NewsRadarItem[] {
  const filtered =
    category === 'ALL'
      ? items
      : items.filter((item) => {
          const cats = Array.isArray(item.categories)
            ? item.categories
            : categorizeNewsHeadline(item.title ?? '').categories;
          return cats.includes(category);
        });
  return filtered.slice(0, limit);
}

/**
 * Fetches live sanitized RSS headlines via `fetch-news-radar` Edge Function (zero API keys),
 * with a clean fallback to public CryptoCompare News API (CORS-friendly, zero API key).
 */
export async function fetchLiveNewsRadar(): Promise<NewsRadarResponse> {
  try {
    const { data, error } = await supabase.functions.invoke('fetch-news-radar', { body: {} });
    if (!error && data && Array.isArray((data as { items?: unknown }).items)) {
      const resp = data as NewsRadarResponse;
      if (resp.items.length > 0) return resp;
    }
  } catch {
    // Fall through to free public CORS-enabled crypto news endpoint
  }

  // Free public CryptoCompare v2 news feed (zero API keys, real CoinDesk/CoinTelegraph/The Block items)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://min-api.cryptocompare.com/data/v2/news/?lang=EN', {
      signal: controller.signal,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        Data?: Array<{
          title?: string;
          url?: string;
          source_info?: { name?: string };
          source?: string;
          published_on?: number;
        }>;
      };
      const raw = (json.Data ?? []).slice(0, 40).map((row) => ({
        title: row.title ?? '',
        url: row.url ?? '',
        source: row.source_info?.name ?? row.source ?? 'Crypto News',
        publishedAt: row.published_on ? new Date(row.published_on * 1000).toISOString() : null,
      }));
      return filterAndSanitizeNewsRadar(raw, 24);
    }
  } catch {
    // Network unreachable
  } finally {
    clearTimeout(timer);
  }

  return {
    items: [],
    fetchedAt: new Date().toISOString(),
    macroShieldActive: false,
    macroReasons: [],
    sourceStatus: 'UNAVAILABLE',
  };
}
