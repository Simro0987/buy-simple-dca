import type { AdvisorSymbol, SanitizedHeadlineItem } from '@/lib/advisorAssets';

export interface RawHeadlineInput {
  title: string;
  source?: string;
  published_at?: string | null;
}

export interface SanitizeHeadlineResult {
  cleanText: string;
  injectionStripped: boolean;
}

export interface MacroShieldResult {
  macroShieldActive: boolean;
  reasons: string[];
  guidanceSk: string;
}

export interface DailyQuotaResult {
  allowed: boolean;
  used: number;
  remaining: number;
  limit: number;
}

export type HeadlineImportanceTier = 'KĽÚČOVÉ' | 'DÔLEŽITÉ' | 'INFO';

export interface HeadlineImportanceResult {
  tier: HeadlineImportanceTier;
  rank: 3 | 2 | 1;
  matchedKeyword: string | null;
}

const KEY_IMPORTANCE_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\bfomc\b/i, label: 'FOMC' },
  { pattern: /\b(fed|federal\s+reserve)\b/i, label: 'FED' },
  { pattern: /\bcpi\b/i, label: 'CPI' },
  { pattern: /\bnfp\b/i, label: 'NFP' },
  { pattern: /\bpowell\b/i, label: 'Powell' },
  { pattern: /\binterest\s+rates?\b/i, label: 'interest rate' },
  { pattern: /\betfs?\b/i, label: 'ETF' },
  { pattern: /\bblackrock\b/i, label: 'BlackRock' },
  { pattern: /\bmicrostrategy\b/i, label: 'MicroStrategy' },
  { pattern: /\bStrategy\b/, label: 'Strategy' },
  { pattern: /\baave\b/i, label: 'Aave' },
  { pattern: /\b(exploits?|exploited)\b/i, label: 'exploit' },
  { pattern: /\b(hacks?|hacked)\b/i, label: 'hack' },
  { pattern: /\b(depegs?|depegged)\b/i, label: 'depeg' },
  { pattern: /\bhalving\b/i, label: 'halving' },
  { pattern: /\bsec\b/i, label: 'SEC' },
  { pattern: /\b(regulation|regulatory|regulators?)\b/i, label: 'regulation' },
  { pattern: /\btariffs?\b/i, label: 'tariff' },
  { pattern: /\brecession\b/i, label: 'recession' },
];

const IMPORTANT_PORTFOLIO_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\bbitcoin\b/i, label: 'Bitcoin' },
  { pattern: /\bbtc\b/i, label: 'BTC' },
  { pattern: /\barbitrum\b/i, label: 'Arbitrum' },
  { pattern: /\bsolana\b/i, label: 'Solana' },
  { pattern: /\bsol\b/i, label: 'SOL' },
  { pattern: /\blido\b/i, label: 'Lido' },
  { pattern: /\bwsteth\b/i, label: 'wstETH' },
  { pattern: /\bchainlink\b/i, label: 'Chainlink' },
  { pattern: /\blink\b/i, label: 'LINK' },
  { pattern: /\bpendle\b/i, label: 'Pendle' },
  { pattern: /\bhyperliquid\b/i, label: 'Hyperliquid' },
  { pattern: /\bhype\b/i, label: 'HYPE' },
  { pattern: /\brender\b/i, label: 'Render' },
  { pattern: /\bsky\b/i, label: 'Sky' },
  { pattern: /\bsusds\b/i, label: 'sUSDS' },
  { pattern: /\busds\b/i, label: 'USDS' },
  { pattern: /\brwa\b/i, label: 'RWA' },
  { pattern: /\bgold\b/i, label: 'Gold' },
  { pattern: /(?:^|\W)s&p\s*500\b/i, label: 'S&P 500' },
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

const MACRO_KEYWORDS: readonly string[] = [
  'fomc',
  'cpi',
  'nfp',
  'fed',
  'powell',
  'ppi',
  'pce',
  'interest rate',
  'ecb',
];

const BASE_PORTFOLIO_KEYWORDS: readonly string[] = [
  'bitcoin',
  'btc',
  'mstr',
  'strategy',
  'aave',
  'lido',
  'wsteth',
  'solana',
  'sol',
  'chainlink',
  'link',
  'hyperliquid',
  'hype',
  'pendle',
  'render',
  'sky',
  'usds',
  'susds',
  'uni',
  'uniswap',
  'near',
  'bmnr',
  'bitmine',
  'etf',
];

const MACRO_SHIELD_TRIGGERS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /\bfomc\b/i, label: 'FOMC zasadnutie' },
  { pattern: /\bcpi\b/i, label: 'CPI inflácia (US)' },
  { pattern: /\bnfp\b/i, label: 'NFP dáta z trhu práce' },
  { pattern: /\bfed\s+rate\b/i, label: 'Rozhodnutie o sadzbách FED' },
  { pattern: /\bpowell\s+speech\b|\bjerome\s+powell\b|\bpowell\b/i, label: 'Prejav šéfa FED (Powell)' },
  { pattern: /\bppi\b/i, label: 'PPI inflačný index' },
  { pattern: /\brate\s+decision\b/i, label: 'Rozhodnutie o úrokových sadzbách' },
];

/**
 * 1. Anti-Prompt-Injection Guardian:
 * Strips HTML, URLs, angle brackets, markdown control tokens, and prompt-injection phrases.
 */
export function sanitizeHeadline(rawTitle: string): SanitizeHeadlineResult {
  let text = String(rawTitle ?? '');
  let injectionStripped = false;

  // Strip HTML tags
  text = text.replace(/<[^>]*>/g, ' ');
  // Strip URLs
  text = text.replace(/https?:\/\/\S+/gi, ' ').replace(/\bwww\.\S+/gi, ' ');
  // Strip angle brackets & markdown control characters
  text = text.replace(/[<>#`*[\]]/g, ' ');

  // Detect and strip prompt-injection phrases
  for (const rx of INJECTION_PATTERNS) {
    rx.lastIndex = 0;
    if (rx.test(text)) {
      injectionStripped = true;
      rx.lastIndex = 0;
      text = text.replace(rx, ' ');
    }
  }

  // Collapse whitespace and cap cleanly at 160 chars
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > 160) {
    text = text.slice(0, 160).trim();
  }

  return { cleanText: text, injectionStripped };
}

function normalizeForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNearDuplicate(a: string, b: string): boolean {
  const na = normalizeForDedup(a);
  const nb = normalizeForDedup(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length > 24 && nb.length > 24 && (na.includes(nb.slice(0, 28)) || nb.includes(na.slice(0, 28)))) {
    return true;
  }
  const wordsA = new Set(na.split(' ').filter((w) => w.length > 2));
  const wordsB = new Set(nb.split(' ').filter((w) => w.length > 2));
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  let overlap = 0;
  for (const w of wordsA) if (wordsB.has(w)) overlap++;
  const jaccard = overlap / (wordsA.size + wordsB.size - overlap);
  return jaccard >= 0.72;
}

/**
 * 2. Keeps headlines within last 48h matching BTC, macro keywords, or active portfolio assets.
 * Deduplicates near-identical titles and returns at most 12 sanitized items.
 */
export function filterRelevantHeadlines(
  items: RawHeadlineInput[],
  activeSymbols: readonly (AdvisorSymbol | string)[] = [],
  now = new Date(),
): SanitizedHeadlineItem[] {
  const nowMs = now.getTime();
  const maxAgeMs = 48 * 3600 * 1000;

  const keywords = new Set<string>([...MACRO_KEYWORDS, ...BASE_PORTFOLIO_KEYWORDS]);
  for (const sym of activeSymbols) {
    const clean = String(sym).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean.length >= 2) keywords.add(clean);
  }

  const out: SanitizedHeadlineItem[] = [];

  for (const item of items) {
    if (out.length >= 12) break;

    if (item.published_at) {
      const pubMs = new Date(item.published_at).getTime();
      if (Number.isFinite(pubMs) && nowMs - pubMs > maxAgeMs) {
        continue;
      }
    }

    const { cleanText, injectionStripped } = sanitizeHeadline(item.title);
    if (cleanText.length < 8) continue;

    const lower = cleanText.toLowerCase();
    let matched = false;
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`\\b${escaped}\\b`, 'i');
      if (rx.test(lower)) {
        matched = true;
        break;
      }
    }
    if (!matched) continue;

    if (out.some((existing) => isNearDuplicate(existing.title, cleanText))) {
      continue;
    }

    out.push({
      title: cleanText,
      source: item.source ?? 'RSS',
      published_at: item.published_at ?? null,
      injection_stripped: injectionStripped,
    });
  }

  return out;
}

/**
 * 3. Detects high-impact macro catalysts (FOMC, CPI, NFP, FED rate, Powell, PPI, rate decision).
 */
export function evaluateMacroShield(
  sanitizedHeadlines: readonly Pick<SanitizedHeadlineItem, 'title'>[],
): MacroShieldResult {
  const reasonsSet = new Set<string>();

  for (const item of sanitizedHeadlines) {
    for (const trigger of MACRO_SHIELD_TRIGGERS) {
      if (trigger.pattern.test(item.title)) {
        reasonsSet.add(trigger.label);
      }
    }
  }

  const reasons = Array.from(reasonsSet);
  const macroShieldActive = reasons.length > 0;

  const guidanceSk = macroShieldActive
    ? 'Zvýšená makro volatilita (FOMC / CPI / NFP / FED) — buď opatrný pri veľkých Market nákupoch a uprednostni 7-dňové Limitné príkazy.'
    : 'Bez bezprostredných makro katalyzátorov v overených správach — štandardná exekúcia podľa enginu.';

  return {
    macroShieldActive,
    reasons,
    guidanceSk,
  };
}

/**
 * 4. Pure FinOps rolling 24h rate limiter for AI weekly briefings.
 */
export function checkDailyBriefingQuota(
  recentTimestampsIso: readonly string[],
  nowIso: string = new Date().toISOString(),
  maxPer24h = 5,
): DailyQuotaResult {
  const limit = Math.max(1, Math.floor(maxPer24h));
  const nowMs = new Date(nowIso).getTime();
  const windowMs = 24 * 3600 * 1000;

  let used = 0;
  for (const ts of recentTimestampsIso) {
    const ms = new Date(ts).getTime();
    if (Number.isFinite(ms) && nowMs - ms >= 0 && nowMs - ms < windowMs) {
      used++;
    }
  }

  const remaining = Math.max(0, limit - used);
  return {
    allowed: used < limit,
    used,
    remaining,
    limit,
  };
}

/**
 * 5. Deterministic Importance & Portfolio Impact Scoring:
 * - KĽÚČOVÉ (rank 3): high-impact macro, ETF, institutional, protocol security, regulatory catalysts
 * - DÔLEŽITÉ (rank 2): direct BTC / Arbitrum / Solana / portfolio / RWA relevance
 * - INFO (rank 1): general crypto & market updates
 */
export function scoreHeadlineImportance(rawTitle: string): HeadlineImportanceResult {
  const { cleanText } = sanitizeHeadline(rawTitle);

  for (const rule of KEY_IMPORTANCE_PATTERNS) {
    if (rule.pattern.test(cleanText)) {
      return { tier: 'KĽÚČOVÉ', rank: 3, matchedKeyword: rule.label };
    }
  }

  for (const rule of IMPORTANT_PORTFOLIO_PATTERNS) {
    if (rule.pattern.test(cleanText)) {
      return { tier: 'DÔLEŽITÉ', rank: 2, matchedKeyword: rule.label };
    }
  }

  return { tier: 'INFO', rank: 1, matchedKeyword: null };
}

/**
 * 6. Wraps cleaned headlines strictly inside <UNTRUSTED_NEWS_DATA>...</UNTRUSTED_NEWS_DATA>.
 */
export function wrapUntrustedNewsBlock(
  sanitizedHeadlines: readonly Pick<SanitizedHeadlineItem, 'title' | 'source'>[],
): string {
  if (!sanitizedHeadlines.length) {
    return '<UNTRUSTED_NEWS_DATA>\n(Žiadne dostupné správy)\n</UNTRUSTED_NEWS_DATA>';
  }
  const lines = sanitizedHeadlines.map((h, i) => {
    const safeTitle = sanitizeHeadline(h.title).cleanText;
    const safeSource = sanitizeHeadline(h.source || 'RSS').cleanText;
    return `${i + 1}. [${safeSource}] ${safeTitle}`;
  });
  return `<UNTRUSTED_NEWS_DATA>\n${lines.join('\n')}\n</UNTRUSTED_NEWS_DATA>`;
}
