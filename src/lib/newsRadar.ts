import { supabase } from '@/integrations/supabase/client';
import {
  evaluateMacroShield,
  sanitizeHeadline,
  scoreHeadlineImportance,
  type HeadlineImportanceTier,
} from '@/lib/briefingSanitizer';

export type NewsRadarCategory = 'TOP' | 'ALL' | 'BTC_MACRO' | 'ARBITRUM_DEFI' | 'SOLANA_RWA';
export type NewsRadarTopicCategory = Exclude<NewsRadarCategory, 'TOP' | 'ALL'>;

export interface NewsRadarItem {
  id: string;
  title: string;
  originalTitle?: string;
  translatedSk?: boolean;
  url: string;
  source: string;
  publishedAt: string | null;
  categories: NewsRadarTopicCategory[];
  isMacro: boolean;
  importance: HeadlineImportanceTier;
  importanceRank: 3 | 2 | 1;
  injectionStripped: boolean;
}

export interface NewsRadarResponse {
  items: NewsRadarItem[];
  fetchedAt: string;
  macroShieldActive: boolean;
  macroReasons: string[];
  sourceStatus: 'OK' | 'UNAVAILABLE';
  sourcesActive?: number;
}

export interface RawNewsInput {
  title: string;
  url: string;
  source: string;
  publishedAt?: string | null;
}

export const NEWS_RADAR_CACHE_TTL_MS = 15 * 60 * 1000;
export const NEWS_RADAR_MAX_AGE_MS = 72 * 3600 * 1000;

export const PUBLIC_RSS_FEEDS: ReadonlyArray<{ source: string; url: string }> = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/.rss/full/' },
  { source: 'Decrypt', url: 'https://decrypt.co/feed' },
  { source: 'The Defiant', url: 'https://thedefiant.io/api/feed' },
  { source: 'Blockworks', url: 'https://blockworks.co/feed' },
  { source: 'CryptoSlate', url: 'https://cryptoslate.com/feed/' },
  {
    source: 'CNBC Economy',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258',
  },
];

const MACRO_HIGHLIGHT_RX =
  /\b(fomc|cpi|nfp|fed|federal\s+reserve|powell|etfs?|ppi|pce|ecb|rate\s+cut|rate\s+hike|interest\s+rates?|inflation|treasury|tariffs?|recession|sec|regulation|blackrock|microstrategy)\b/i;

const ARBITRUM_DEFI_RX =
  /\b(arbitrum|aave|defi|lido|wsteth|pendle|uniswap|uni|chainlink|link|sky|usds|susds|ethereum|eth|l2|rollup|wbtc|hyperliquid|hype|exploit|hack|depeg)\b/i;

const SOLANA_RWA_RX =
  /\b(solana|sol|rwa|tokenized|mstr|microstrategy|strategy|gold|gld|sp500|s&p\s*500|berkshire|jupiter|render|xstock|bmnr)\b/i;

const BTC_MACRO_RX =
  /\b(bitcoin|btc|halving|satoshi|lightning|etfs?|fomc|cpi|nfp|fed|federal\s+reserve|powell|macro|inflation|treasury|tariffs?|recession|blackrock|sec|regulation)\b/i;

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function decodeXmlEntities(input: string): string {
  return String(input ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&ndash;|&mdash;/gi, '-')
    .replace(/&nbsp;/gi, ' ');
}

/**
 * Pure XML parser supporting both RSS 2.0 `<item>` and Atom `<entry>` feeds.
 */
export function parseRssOrAtomXml(xml: string, source: string, maxPerFeed = 15): RawNewsInput[] {
  const out: RawNewsInput[] = [];
  const blockRx = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRx.exec(xml)) !== null && out.length < maxPerFeed) {
    const block = match[2];
    const titleRaw = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? '';

    const linkHrefAlternate =
      /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1] ??
      /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i.exec(block)?.[1];
    const linkHrefAny = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1];
    const linkText = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1];
    const linkRaw = linkHrefAlternate ?? linkHrefAny ?? linkText ?? '';

    const dateRaw =
      /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1] ??
      /<published\b[^>]*>([\s\S]*?)<\/published>/i.exec(block)?.[1] ??
      /<updated\b[^>]*>([\s\S]*?)<\/updated>/i.exec(block)?.[1] ??
      /<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i.exec(block)?.[1] ??
      '';

    const decodedTitle = decodeXmlEntities(titleRaw).trim();
    const cleanUrl = decodeXmlEntities(linkRaw).trim();
    if (!decodedTitle || !isSafeExternalHttpUrl(cleanUrl)) continue;

    let isoDate: string | null = null;
    if (dateRaw) {
      const parsedDate = new Date(decodeXmlEntities(dateRaw).trim());
      if (Number.isFinite(parsedDate.getTime())) {
        isoDate = parsedDate.toISOString();
      }
    }

    out.push({
      title: decodedTitle,
      url: cleanUrl,
      source,
      publishedAt: isoDate,
    });
  }

  return out;
}

export function categorizeNewsHeadline(title: string): {
  categories: NewsRadarTopicCategory[];
  isMacro: boolean;
} {
  const isMacro = MACRO_HIGHLIGHT_RX.test(title);
  const cats: NewsRadarTopicCategory[] = [];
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

function normalizeDedupTokens(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

function isSimilarHeadline(a: string, b: string): boolean {
  const compactA = a.toLowerCase().replace(/[^a-z0-9]/g, '');
  const compactB = b.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compactA || !compactB) return false;
  if (compactA === compactB) return true;
  const prefixLen = Math.min(30, compactA.length, compactB.length);
  if (prefixLen >= 22 && compactA.slice(0, prefixLen) === compactB.slice(0, prefixLen)) {
    return true;
  }
  const tokensA = new Set(normalizeDedupTokens(a));
  const tokensB = new Set(normalizeDedupTokens(b));
  if (tokensA.size === 0 || tokensB.size === 0) return false;
  let overlap = 0;
  for (const t of tokensA) if (tokensB.has(t)) overlap++;
  const jaccard = overlap / (tokensA.size + tokensB.size - overlap);
  return jaccard >= 0.65;
}

export function sortByImportanceAndDate(items: readonly NewsRadarItem[]): NewsRadarItem[] {
  return [...items].sort((a, b) => {
    if (b.importanceRank !== a.importanceRank) {
      return b.importanceRank - a.importanceRank;
    }
    const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return tb - ta;
  });
}

export function filterAndSanitizeNewsRadar(
  rawItems: readonly RawNewsInput[],
  maxItems = 20,
  nowMs = Date.now(),
): NewsRadarResponse {
  const collected: NewsRadarItem[] = [];
  const activeSources = new Set<string>();

  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    const decoded = decodeXmlEntities(raw.title);
    const { cleanText, injectionStripped } = sanitizeHeadline(decoded);
    if (cleanText.length < 10) continue;
    if (!isSafeExternalHttpUrl(raw.url)) continue;

    if (raw.publishedAt) {
      const ts = new Date(raw.publishedAt).getTime();
      if (Number.isFinite(ts) && nowMs - ts > NEWS_RADAR_MAX_AGE_MS) {
        continue;
      }
    }

    if (collected.some((existing) => isSimilarHeadline(existing.title, cleanText))) {
      continue;
    }

    const { categories, isMacro } = categorizeNewsHeadline(cleanText);
    const importance = scoreHeadlineImportance(cleanText);
    const cleanSource = sanitizeHeadline(raw.source || 'RSS').cleanText || 'RSS';
    const compactKey = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14);

    activeSources.add(cleanSource);
    collected.push({
      id: `news-${compactKey}-${i}`,
      title: cleanText,
      url: raw.url,
      source: cleanSource,
      publishedAt: raw.publishedAt ?? null,
      categories,
      isMacro,
      importance: importance.tier,
      importanceRank: importance.rank,
      injectionStripped,
    });
  }

  const sorted = sortByImportanceAndDate(collected).slice(0, maxItems);
  const shield = evaluateMacroShield(sorted);

  return {
    items: sorted,
    fetchedAt: new Date(nowMs).toISOString(),
    macroShieldActive: shield.macroShieldActive,
    macroReasons: shield.reasons,
    sourceStatus: sorted.length > 0 ? 'OK' : 'UNAVAILABLE',
    sourcesActive: activeSources.size,
  };
}

const TRANSLATION_CACHE_KEY = 'btc_advisor_news_sk_cache_v1';
const TRANSLATE_TIMEOUT_MS = 3000;
const memoryTranslationCache = new Map<string, string>();

function readTranslationCache(): Record<string, string> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(TRANSLATION_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeTranslationCacheEntry(url: string, translated: string): void {
  memoryTranslationCache.set(url, translated);
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const current = readTranslationCache();
    current[url] = translated;
    // Keep cache bounded to 120 most recent URLs
    const keys = Object.keys(current);
    if (keys.length > 120) {
      for (const k of keys.slice(0, keys.length - 120)) {
        delete current[k];
      }
    }
    window.localStorage.setItem(TRANSLATION_CACHE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Translates an English RSS headline into natural Slovak with URL-level caching
 * and a strict 3s timeout. Returns the original English title safely on failure/timeout.
 */
export async function translateHeadlineToSlovak(
  englishTitle: string,
  articleUrl: string,
): Promise<{ title: string; translatedSk: boolean }> {
  const clean = String(englishTitle ?? '').trim();
  if (!clean) return { title: clean, translatedSk: false };

  const memHit = memoryTranslationCache.get(articleUrl);
  if (memHit) return { title: memHit, translatedSk: true };

  const stored = readTranslationCache()[articleUrl];
  if (stored) {
    memoryTranslationCache.set(articleUrl, stored);
    return { title: stored, translatedSk: true };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSLATE_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=sk&dt=t&q=${encodeURIComponent(clean)}`,
      { signal: controller.signal },
    );
    if (res.ok) {
      const json = (await res.json()) as unknown;
      if (Array.isArray(json) && Array.isArray(json[0])) {
        const translated = (json[0] as unknown[])
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
        if (translated.length >= 6) {
          writeTranslationCacheEntry(articleUrl, translated);
          return { title: translated, translatedSk: true };
        }
      }
    }
  } catch {
    // Graceful fallback to original English headline
  } finally {
    clearTimeout(timer);
  }

  return { title: clean, translatedSk: false };
}

export async function translateNewsItemsToSlovak(
  items: readonly NewsRadarItem[],
): Promise<NewsRadarItem[]> {
  return Promise.all(
    items.map(async (item) => {
      if (item.translatedSk) return item;
      const { title, translatedSk } = await translateHeadlineToSlovak(
        item.originalTitle ?? item.title,
        item.url,
      );
      return {
        ...item,
        originalTitle: item.originalTitle ?? item.title,
        title,
        translatedSk,
      };
    }),
  );
}

export function normalizeNewsRadarResponse(raw: NewsRadarResponse | null): NewsRadarResponse | null {
  if (!raw || !Array.isArray(raw.items)) return null;
  const normalizedItems: NewsRadarItem[] = raw.items
    .filter((item) => item && typeof item.title === 'string' && typeof item.url === 'string')
    .map((item, idx) => {
      const { cleanText, injectionStripped } = sanitizeHeadline(decodeXmlEntities(item.title));
      const scoringSource = item.originalTitle ? decodeXmlEntities(item.originalTitle) : cleanText;
      const { categories, isMacro } = categorizeNewsHeadline(scoringSource);
      const scored = scoreHeadlineImportance(scoringSource);
      const validImportance =
        item.importance === 'KĽÚČOVÉ' || item.importance === 'DÔLEŽITÉ' || item.importance === 'INFO'
          ? item.importance
          : scored.tier;
      const validRank: 3 | 2 | 1 =
        item.importanceRank === 3 || item.importanceRank === 2 || item.importanceRank === 1
          ? item.importanceRank
          : scored.rank;
      return {
        id: item.id || `news-norm-${idx}`,
        title: cleanText,
        originalTitle: item.originalTitle,
        translatedSk: Boolean(item.translatedSk),
        url: item.url,
        source: item.source || 'RSS',
        publishedAt: item.publishedAt ?? null,
        categories: Array.isArray(item.categories) && item.categories.length > 0 ? item.categories : categories,
        isMacro: typeof item.isMacro === 'boolean' ? item.isMacro : isMacro,
        importance: validImportance,
        importanceRank: validRank,
        injectionStripped: Boolean(item.injectionStripped || injectionStripped),
      };
    });

  const sorted = sortByImportanceAndDate(normalizedItems).slice(0, 20);
  const shield = evaluateMacroShield(sorted);
  return {
    items: sorted,
    fetchedAt: raw.fetchedAt || new Date().toISOString(),
    macroShieldActive: raw.macroShieldActive || shield.macroShieldActive,
    macroReasons: raw.macroReasons?.length ? raw.macroReasons : shield.reasons,
    sourceStatus: sorted.length > 0 ? 'OK' : 'UNAVAILABLE',
    sourcesActive: raw.sourcesActive ?? new Set(sorted.map((i) => i.source)).size,
  };
}

export function isNewsRadarCacheFresh(
  cached: NewsRadarResponse | null,
  nowMs = Date.now(),
): boolean {
  if (!cached || cached.items.length === 0 || !cached.fetchedAt) return false;
  const fetchedMs = new Date(cached.fetchedAt).getTime();
  if (!Number.isFinite(fetchedMs)) return false;
  return nowMs - fetchedMs >= 0 && nowMs - fetchedMs < NEWS_RADAR_CACHE_TTL_MS;
}

export function filterNewsByCategory(
  items: readonly NewsRadarItem[],
  category: NewsRadarCategory,
  limit = 12,
): NewsRadarItem[] {
  const ordered = sortByImportanceAndDate(items);
  let filtered: NewsRadarItem[];
  if (category === 'ALL') {
    filtered = ordered;
  } else if (category === 'TOP') {
    filtered = ordered.filter(
      (item) => item.importance === 'KĽÚČOVÉ' || item.importance === 'DÔLEŽITÉ',
    );
  } else {
    filtered = ordered.filter((item) => {
      const cats = Array.isArray(item.categories)
        ? item.categories
        : categorizeNewsHeadline(item.title ?? '').categories;
      return cats.includes(category);
    });
  }
  return filtered.slice(0, limit);
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches live sanitized headlines via `fetch-news-radar` Edge Function (8 parallel public RSS feeds),
 * with a fast parallel CORS-enabled public multi-source fallback (zero paid API keys) so local/preview
 * environments always auto-populate with real headlines.
 */
export async function fetchLiveNewsRadar(): Promise<NewsRadarResponse> {
  try {
    const { data, error } = await supabase.functions.invoke('fetch-news-radar', { body: {} });
    if (!error && data && Array.isArray((data as { items?: unknown }).items)) {
      const normalized = normalizeNewsRadarResponse(data as NewsRadarResponse);
      if (normalized && normalized.items.length > 0) {
        const translated = await translateNewsItemsToSlovak(normalized.items);
        return { ...normalized, items: translated };
      }
    }
  } catch {
    // Fall through to free public CORS-friendly multi-source aggregation
  }

  // Parallel fallback: CryptoCompare v2 multi-source feed + public RSS-to-JSON mirrors (4s timeout each)
  const rss2jsonFeeds: ReadonlyArray<{ source: string; rssUrl: string }> = [
    { source: 'CoinDesk', rssUrl: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
    { source: 'Cointelegraph', rssUrl: 'https://cointelegraph.com/rss' },
    { source: 'CNBC Economy', rssUrl: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258' },
  ];

  const [ccResult, ...rssMirrorResults] = await Promise.allSettled([
    fetchJsonWithTimeout<{
      Data?: Array<{
        title?: string;
        url?: string;
        source_info?: { name?: string };
        source?: string;
        published_on?: number;
      }>;
    }>('https://min-api.cryptocompare.com/data/v2/news/?lang=EN', 4000),
    ...rss2jsonFeeds.map((f) =>
      fetchJsonWithTimeout<{
        status?: string;
        items?: Array<{ title?: string; link?: string; pubDate?: string }>;
      }>(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(f.rssUrl)}`, 4000).then(
        (json) => ({ source: f.source, json }),
      ),
    ),
  ]);

  const combined: RawNewsInput[] = [];

  if (ccResult.status === 'fulfilled' && ccResult.value?.Data) {
    for (const row of ccResult.value.Data.slice(0, 40)) {
      combined.push({
        title: row.title ?? '',
        url: row.url ?? '',
        source: row.source_info?.name ?? row.source ?? 'Crypto News',
        publishedAt: row.published_on ? new Date(row.published_on * 1000).toISOString() : null,
      });
    }
  }

  for (const res of rssMirrorResults) {
    if (res.status === 'fulfilled' && res.value.json?.status === 'ok' && Array.isArray(res.value.json.items)) {
      for (const item of res.value.json.items.slice(0, 12)) {
        const parsedDate = item.pubDate ? new Date(item.pubDate.replace(' ', 'T') + 'Z') : null;
        combined.push({
          title: item.title ?? '',
          url: item.link ?? '',
          source: res.value.source,
          publishedAt: parsedDate && Number.isFinite(parsedDate.getTime()) ? parsedDate.toISOString() : null,
        });
      }
    }
  }

  if (combined.length > 0) {
    const base = filterAndSanitizeNewsRadar(combined, 20);
    const translated = await translateNewsItemsToSlovak(base.items);
    return { ...base, items: translated };
  }

  return {
    items: [],
    fetchedAt: new Date().toISOString(),
    macroShieldActive: false,
    macroReasons: [],
    sourceStatus: 'UNAVAILABLE',
    sourcesActive: 0,
  };
}
