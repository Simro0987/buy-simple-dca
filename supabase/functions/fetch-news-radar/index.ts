import { corsHeaders } from '../_shared/cron-auth.ts';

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

const MACRO_HIGHLIGHT_RX =
  /\b(fomc|cpi|nfp|fed|federal reserve|powell|etf|ppi|pce|ecb|rate cut|rate hike|interest rate|inflation|treasury)\b/i;

const ARBITRUM_DEFI_RX =
  /\b(arbitrum|aave|defi|lido|wsteth|pendle|uniswap|uni|chainlink|link|sky|usds|susds|ethereum|eth|l2|rollup|wbtc)\b/i;

const SOLANA_RWA_RX =
  /\b(solana|sol|rwa|tokenized|mstr|microstrategy|strategy|gold|gld|sp500|s&p 500|berkshire|jupiter|render|xstock|bmnr)\b/i;

const BTC_MACRO_RX = /\b(bitcoin|btc|halving|satoshi|lightning|etf|fomc|cpi|nfp|fed|powell|macro|inflation|treasury)\b/i;

function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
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

function isSafeUrl(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function fetchRss(url: string, source: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'BTC-Cycle-Advisor-NewsRadar/1.0',
        Accept: 'application/rss+xml, application/xml, text/xml',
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
      const linkRaw =
        /<link[^>]*href=["']([^"']+)["']/i.exec(block)?.[1] ??
        /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block)?.[1] ??
        '';
      const dateRaw =
        /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block)?.[1] ??
        /<published\b[^>]*>([\s\S]*?)<\/published>/i.exec(block)?.[1] ??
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
    const [coindesk, cointelegraph, theblock, fedNews] = await Promise.all([
      fetchRss('https://www.coindesk.com/arc/outboundfeeds/rss/', 'CoinDesk'),
      fetchRss('https://cointelegraph.com/rss', 'CoinTelegraph'),
      fetchRss('https://www.theblock.co/rss.xml', 'The Block'),
      fetchRss('https://www.federalreserve.gov/feeds/press_monetary.xml', 'Federal Reserve'),
    ]);

    const combined = [...coindesk, ...cointelegraph, ...theblock, ...fedNews];
    const seen = new Set<string>();
    const items: Array<{
      id: string;
      title: string;
      url: string;
      source: string;
      publishedAt: string | null;
      categories: string[];
      isMacro: boolean;
      injectionStripped: boolean;
    }> = [];

    const macroReasons = new Set<string>();

    for (let i = 0; i < combined.length; i++) {
      if (items.length >= 24) break;
      const row = combined[i];
      const { cleanText, injectionStripped } = sanitizeTitle(row.title);
      if (cleanText.length < 10) continue;
      const key = cleanText.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 36);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      const isMacro = MACRO_HIGHLIGHT_RX.test(cleanText) || row.source === 'Federal Reserve';
      if (isMacro) {
        if (/\bfomc\b/i.test(cleanText)) macroReasons.add('FOMC zasadnutie');
        if (/\bcpi\b/i.test(cleanText)) macroReasons.add('CPI inflácia (US)');
        if (/\bnfp\b/i.test(cleanText)) macroReasons.add('NFP trh práce');
        if (/\bfed|powell|federal reserve\b/i.test(cleanText) || row.source === 'Federal Reserve') {
          macroReasons.add('FED / úrokové sadzby');
        }
        if (/\betf\b/i.test(cleanText)) macroReasons.add('Spot ETF toky');
      }

      const cats: string[] = [];
      if (BTC_MACRO_RX.test(cleanText) || isMacro) cats.push('BTC_MACRO');
      if (ARBITRUM_DEFI_RX.test(cleanText)) cats.push('ARBITRUM_DEFI');
      if (SOLANA_RWA_RX.test(cleanText)) cats.push('SOLANA_RWA');
      if (cats.length === 0) cats.push('BTC_MACRO');

      items.push({
        id: `rss-${key.slice(0, 12)}-${i}`,
        title: cleanText,
        url: row.url,
        source: row.source,
        publishedAt: row.publishedAt,
        categories: cats,
        isMacro,
        injectionStripped,
      });
    }

    items.sort((a, b) => {
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    });

    return new Response(
      JSON.stringify({
        items,
        fetchedAt: new Date().toISOString(),
        macroShieldActive: macroReasons.size > 0,
        macroReasons: Array.from(macroReasons),
        sourceStatus: items.length > 0 ? 'OK' : 'UNAVAILABLE',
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
        error: err instanceof Error ? err.message : 'Chyba RSS radaru',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
