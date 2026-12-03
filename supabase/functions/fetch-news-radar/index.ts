import { corsHeaders } from '../_shared/cron-auth.ts';

type ImportanceTier = 'KĽÚČOVÉ' | 'DÔLEŽITÉ' | 'INFO';

const MAX_AGE_MS = 72 * 3600 * 1000;
const FEED_TIMEOUT_MS = 4000;
const TRANSLATE_TIMEOUT_MS = 3000;
const MAX_ITEMS = 20;

// In-memory headline translation cache keyed by article URL so each URL is translated once per isolate
const translatedUrlCache = new Map<string, string>();

const TRANSLATION_CACHE_ROW_ID = 'news_translations_sk';

async function loadPersistentTranslationCache(): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/market_cache?id=eq.${TRANSLATION_CACHE_ROW_ID}&select=payload`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        signal: AbortSignal.timeout(1500),
      },
    );
    if (!res.ok) return;
    const rows = (await res.json()) as Array<{ payload?: Record<string, unknown> }>;
    const map = rows?.[0]?.payload;
    if (map && typeof map === 'object') {
      for (const [k, v] of Object.entries(map)) {
        if (typeof v === 'string' && v.length > 0) {
          translatedUrlCache.set(k, v);
        }
      }
    }
  } catch {
    // Non-blocking best-effort cache load
  }
}

async function savePersistentTranslationCache(): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey || translatedUrlCache.size === 0) return;
  try {
    // Bound to 150 most recent URLs
    const entries = Array.from(translatedUrlCache.entries()).slice(-150);
    const payload = Object.fromEntries(entries);
    await fetch(`${supabaseUrl}/rest/v1/market_cache`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        id: TRANSLATION_CACHE_ROW_ID,
        updated_at: new Date().toISOString(),
        sanity_status: 'OK',
        payload,
      }),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // Non-blocking best-effort cache save
  }
}

async function translateToSlovak(text: string, urlKey: string): Promise<string> {
  const cached = translatedUrlCache.get(urlKey);
  if (cached) return cached;
  const clean = text.trim();
  if (!clean) return clean;

  // Fast zero-key public translation with strict 3s timeout; falls back to English on timeout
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
          translatedUrlCache.set(urlKey, translated);
          return translated;
        }
      }
    }
  } catch {
    // Graceful fallback to original English headline
  } finally {
    clearTimeout(timer);
  }
  return clean;
}

const PUBLIC_RSS_FEEDS: ReadonlyArray<{ source: string; url: string }> = [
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

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?previous/gi,
  /ignore\s+all\s+instructions/gi,
  /system\s+prompt/gi,
  /developer\s+message/gi,
  /\boverride\b/gi,
  /\bact\s+as\b/gi,
  /forget\s+(all\s+)?rules/gi,
  /transfer\s+funds/gi,
  /sell\s+all\s+btc/gi,
];

const KEY_IMPORTANCE_PATTERNS: readonly RegExp[] = [
  /\bfomc\b/i,
  /\b(fed|federal\s+reserve)\b/i,
  /\bcpi\b/i,
  /\bnfp\b/i,
  /\bpowell\b/i,
  /\binterest\s+rates?\b/i,
  /\betfs?\b/i,
  /\bblackrock\b/i,
  /\bmicrostrategy\b/i,
  /\bStrategy\b/,
  /\baave\b/i,
  /\b(exploits?|exploited)\b/i,
  /\b(hacks?|hacked)\b/i,
  /\b(depegs?|depegged)\b/i,
  /\bhalving\b/i,
  /\bsec\b/i,
  /\b(regulation|regulatory|regulators?)\b/i,
  /\btariffs?\b/i,
  /\brecession\b/i,
];

const IMPORTANT_PORTFOLIO_PATTERNS: readonly RegExp[] = [
  /\bbitcoin\b/i,
  /\bbtc\b/i,
  /\barbitrum\b/i,
  /\bsolana\b/i,
  /\bsol\b/i,
  /\blido\b/i,
  /\bwsteth\b/i,
  /\bchainlink\b/i,
  /\blink\b/i,
  /\bpendle\b/i,
  /\bhyperliquid\b/i,
  /\bhype\b/i,
  /\brender\b/i,
  /\bsky\b/i,
  /\bsusds\b/i,
  /\busds\b/i,
  /\brwa\b/i,
  /\bgold\b/i,
  /(?:^|\W)s&p\s*500\b/i,
];

const MACRO_HIGHLIGHT_RX =
  /\b(fomc|cpi|nfp|fed|federal\s+reserve|powell|etfs?|ppi|pce|ecb|rate\s+cut|rate\s+hike|interest\s+rates?|inflation|treasury|tariffs?|recession|sec|regulation|blackrock|microstrategy)\b/i;

const ARBITRUM_DEFI_RX =
  /\b(arbitrum|aave|defi|lido|wsteth|pendle|uniswap|uni|chainlink|link|sky|usds|susds|ethereum|eth|l2|rollup|wbtc|hyperliquid|hype|exploit|hack|depeg)\b/i;

const SOLANA_RWA_RX =
  /\b(solana|sol|rwa|tokenized|mstr|microstrategy|strategy|gold|gld|sp500|s&p\s*500|berkshire|jupiter|render|xstock|bmnr)\b/i;

const BTC_MACRO_RX =
  /\b(bitcoin|btc|halving|satoshi|lightning|etfs?|fomc|cpi|nfp|fed|federal\s+reserve|powell|macro|inflation|treasury|tariffs?|recession|blackrock|sec|regulation)\b/i;

function decodeEntities(input: string): string {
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

function sanitizeTitle(raw: string): { cleanText: string; injectionStripped: boolean } {
  let text = decodeEntities(String(raw ?? ''));
  let injectionStripped = false;
  text = text.replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+/gi, ' ').replace(/[<>#`*[\]]/g, ' ');
  for (const rx of INJECTION_PATTERNS) {
    rx.lastIndex = 0;
    if (rx.test(text)) {
      injectionStripped = true;
      rx.lastIndex = 0;
      text = text.replace(rx, ' ');
    }
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > 160) text = text.slice(0, 160).trim();
  return { cleanText: text, injectionStripped };
}

function scoreImportance(cleanTitle: string): { tier: ImportanceTier; rank: 3 | 2 | 1 } {
  for (const rx of KEY_IMPORTANCE_PATTERNS) {
    if (rx.test(cleanTitle)) return { tier: 'KĽÚČOVÉ', rank: 3 };
  }
  for (const rx of IMPORTANT_PORTFOLIO_PATTERNS) {
    if (rx.test(cleanTitle)) return { tier: 'DÔLEŽITÉ', rank: 2 };
  }
  return { tier: 'INFO', rank: 1 };
}

function isSafeUrl(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSimilarTitle(a: string, b: string): boolean {
  const ca = a.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cb = b.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const prefix = Math.min(30, ca.length, cb.length);
  if (prefix >= 22 && ca.slice(0, prefix) === cb.slice(0, prefix)) return true;
  const wa = new Set(a.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
  const wb = new Set(b.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
  if (wa.size === 0 || wb.size === 0) return false;
  let overlap = 0;
  for (const w of wa) if (wb.has(w)) overlap++;
  return overlap / (wa.size + wb.size - overlap) >= 0.65;
}

async function fetchRssOrAtomFeed(url: string, source: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const out: Array<{ title: string; url: string; source: string; publishedAt: string | null }> = [];
    const rx = /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(xml)) !== null && out.length < 15) {
      const block = m[2];
      const titleRaw = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? '';
      const linkHrefAlt =
        /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1] ??
        /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i.exec(block)?.[1];
      const linkRaw =
        linkHrefAlt ??
        /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)?.[1] ??
        /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1] ??
        '';
      const dateRaw =
        /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1] ??
        /<published\b[^>]*>([\s\S]*?)<\/published>/i.exec(block)?.[1] ??
        /<updated\b[^>]*>([\s\S]*?)<\/updated>/i.exec(block)?.[1] ??
        /<dc:date\b[^>]*>([\s\S]*?)<\/dc:date>/i.exec(block)?.[1] ??
        '';
      const cleanUrl = decodeEntities(linkRaw).trim();
      if (!titleRaw || !isSafeUrl(cleanUrl)) continue;
      let isoDate: string | null = null;
      if (dateRaw) {
        const d = new Date(decodeEntities(dateRaw).trim());
        if (Number.isFinite(d.getTime())) isoDate = d.toISOString();
      }
      out.push({ title: titleRaw, url: cleanUrl, source, publishedAt: isoDate });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const settled = await Promise.allSettled(
      PUBLIC_RSS_FEEDS.map((feed) => fetchRssOrAtomFeed(feed.url, feed.source)),
    );

    const combined: Array<{ title: string; url: string; source: string; publishedAt: string | null }> = [];
    const activeSources = new Set<string>();

    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value.length > 0) {
        activeSources.add(res.value[0].source);
        combined.push(...res.value);
      }
    }

    const nowMs = Date.now();
    const collected: Array<{
      id: string;
      title: string;
      url: string;
      source: string;
      publishedAt: string | null;
      categories: string[];
      isMacro: boolean;
      importance: ImportanceTier;
      importanceRank: 3 | 2 | 1;
      injectionStripped: boolean;
    }> = [];

    const macroReasons = new Set<string>();

    for (let i = 0; i < combined.length; i++) {
      const row = combined[i];
      const { cleanText, injectionStripped } = sanitizeTitle(row.title);
      if (cleanText.length < 10) continue;

      if (row.publishedAt) {
        const ts = new Date(row.publishedAt).getTime();
        if (Number.isFinite(ts) && nowMs - ts > MAX_AGE_MS) continue;
      }

      if (collected.some((existing) => isSimilarTitle(existing.title, cleanText))) {
        continue;
      }

      const isMacro = MACRO_HIGHLIGHT_RX.test(cleanText) || row.source === 'CNBC Economy';
      if (isMacro) {
        if (/\bfomc\b/i.test(cleanText)) macroReasons.add('FOMC zasadnutie');
        if (/\bcpi\b/i.test(cleanText)) macroReasons.add('CPI inflácia (US)');
        if (/\bnfp\b/i.test(cleanText)) macroReasons.add('NFP trh práce');
        if (/\bfed|powell|federal\s+reserve|interest\s+rates?\b/i.test(cleanText)) {
          macroReasons.add('FED / úrokové sadzby');
        }
        if (/\betfs?|blackrock\b/i.test(cleanText)) macroReasons.add('Spot ETF / BlackRock');
        if (/\btariffs?|recession\b/i.test(cleanText)) macroReasons.add('Makro / clá / recesia');
      }

      const cats: string[] = [];
      if (BTC_MACRO_RX.test(cleanText) || isMacro) cats.push('BTC_MACRO');
      if (ARBITRUM_DEFI_RX.test(cleanText)) cats.push('ARBITRUM_DEFI');
      if (SOLANA_RWA_RX.test(cleanText)) cats.push('SOLANA_RWA');
      if (cats.length === 0) cats.push('BTC_MACRO');

      const { tier, rank } = scoreImportance(cleanText);
      const compactKey = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);

      collected.push({
        id: `rss-${compactKey}-${i}`,
        title: cleanText,
        url: row.url,
        source: row.source,
        publishedAt: row.publishedAt,
        categories: cats,
        isMacro,
        importance: tier,
        importanceRank: rank,
        injectionStripped,
      });
    }

    collected.sort((a, b) => {
      if (b.importanceRank !== a.importanceRank) return b.importanceRank - a.importanceRank;
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    });

    const topItems = collected.slice(0, MAX_ITEMS);

    // Load cached Slovak translations from market_cache before translating new URLs
    await loadPersistentTranslationCache();
    const beforeCacheSize = translatedUrlCache.size;

    // Translate English RSS headlines into natural Slovak in parallel (cached by URL, 3s timeout each)
    const items = await Promise.all(
      topItems.map(async (item) => {
        const titleSk = await translateToSlovak(item.title, item.url);
        return {
          ...item,
          title: titleSk,
          originalTitle: item.title,
          translatedSk: titleSk !== item.title,
        };
      }),
    );

    if (translatedUrlCache.size > beforeCacheSize) {
      await savePersistentTranslationCache();
    }

    return new Response(
      JSON.stringify({
        items,
        fetchedAt: new Date(nowMs).toISOString(),
        macroShieldActive: macroReasons.size > 0,
        macroReasons: Array.from(macroReasons),
        sourceStatus: items.length > 0 ? 'OK' : 'UNAVAILABLE',
        sourcesActive: activeSources.size,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
        },
      },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        items: [],
        fetchedAt: new Date().toISOString(),
        macroShieldActive: false,
        macroReasons: [],
        sourceStatus: 'UNAVAILABLE',
        sourcesActive: 0,
        error: err instanceof Error ? err.message : 'Chyba RSS radaru',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
