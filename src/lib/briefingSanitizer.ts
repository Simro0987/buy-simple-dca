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
 * 5. Wraps cleaned headlines strictly inside <UNTRUSTED_NEWS_DATA>...</UNTRUSTED_NEWS_DATA>.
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
