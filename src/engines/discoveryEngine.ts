// Phase 2 — Discovery Engine (pure, no I/O). Inputs come from live public APIs fetched in
// `discoverySources.ts`; when a metric is missing it stays null and is never invented.
//
// Valuation (Graham / Buffett):
//  · Crypto: owner earnings = annualized holders revenue (DefiLlama dailyHoldersRevenue × 365/30).
//    Graham value V = E × (8.5 + 2g), g = earnings growth % (30d vs 1y monthly average, clamped 0–15).
//  · Tokenized stocks (Phase 7): real TTM EPS + ROE from SEC EDGAR XBRL (10-K/10-Q, free, no key) →
//    P/E = live xStock price / EPS, Graham V = EPS × (8.5 + 2g), g = 5Y EPS CAGR clamped 0–10 (Buffett-conservative),
//    ROE as the Buffett quality score. When the fundamentals file is unavailable → 5Y median close
//    (Yahoo via market-proxy), clearly labelled `Fallback: 5R medián ceny`. ETFs / commodities keep the trend value.
//  · Entry price = intrinsic value × (1 − 30 % Margin of Safety).
// Mandatory security: GoPlus (EVM) / RugCheck (Solana) — honeypot, high tax, suspicious contract, low liquidity.

import type { AssetCategory } from '@/lib/advisorAssets';
import { dcaNetworkBanReason, isDcaNetworkAllowed, type NetworkId } from './curatorEngine';
import { isBtcBleeder } from './btcRelative';

export type AssetClass = 'CRYPTO' | 'TOKENIZED_STOCK' | 'TOKENIZED_ETF' | 'TOKENIZED_COMMODITY';

export interface DiscoveryCandidate {
  id: string; // stable: `${network}:${address|symbol}`
  symbol: string;
  name: string;
  assetClass: AssetClass;
  network: NetworkId;
  address: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  /** annualized owner earnings (holders revenue) in USD */
  ownerEarningsUsd: number | null;
  earningsGrowthPct: number | null;
  /** TradFi proxy: per-unit trend value (5Y median close) */
  trendValueUsd: number | null;
  /** Phase 7 — real stock fundamentals (SEC EDGAR, TTM). Absent / null → fallback valuation. */
  epsTtm?: number | null;
  roePct?: number | null;
  epsGrowth5yPct?: number | null;
  athChangePct: number | null;
  change30dPct: number | null;
  change1yPct: number | null;
  source: string;
  /** CoinGecko id (90D TOKEN/BTC fallback) */
  geckoId?: string | null;
}

export type SecurityStatus = 'PASS' | 'FAIL' | 'UNKNOWN';
export interface SecurityReport {
  status: SecurityStatus;
  flags: string[];
  source: 'GoPlus' | 'RugCheck' | 'xStocks issuer' | 'n/a';
  liquidityUsd: number | null;
}

export const MIN_SCORE = 60;
export const REMOVE_SCORE = 50; // hysteresis vs MIN_SCORE
export const MIN_LIQUIDITY_USD = 250_000;
export const MARGIN_OF_SAFETY = 0.3;
export const NEAR_ENTRY_PCT = 5;
export const MAX_TAX_PCT = 5;
export const SLOT_SOFT_CAP = 12;
export const SLOT_HARD_CAP = 15;
export const MIN_SANE_PE = 2;
export const MIN_MCAP_USD = 100_000_000;
export const MAX_WATCHLIST = 12;

const r2 = (x: number) => Math.round(x * 100) / 100;
/** prices: 6 significant digits (tiny token prices must not round to 0) */
const sig = (x: number) => (x === 0 ? 0 : Number(x.toPrecision(6)));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

// ── Security parsers ──────────────────────────────────────────────────────────

/** GoPlus token_security result for ONE address. Missing fields never pass silently. */
export function parseGoPlus(r: Record<string, unknown> | null | undefined): SecurityReport {
  if (!r || typeof r !== 'object') return { status: 'UNKNOWN', flags: ['GoPlus bez dát'], source: 'GoPlus', liquidityUsd: null };
  const flags: string[] = [];
  const yes = (k: string) => String(r[k] ?? '') === '1';
  if (yes('is_honeypot')) flags.push('Honeypot');
  if (yes('cannot_sell_all') || yes('cannot_buy')) flags.push('Obmedzený predaj/nákup');
  const buy = num(r.buy_tax), sell = num(r.sell_tax);
  if ((buy ?? 0) * 100 > MAX_TAX_PCT || (sell ?? 0) * 100 > MAX_TAX_PCT) flags.push(`Vysoká daň (${r2((buy ?? 0) * 100)} / ${r2((sell ?? 0) * 100)} %)`);
  if (yes('hidden_owner')) flags.push('Skrytý vlastník');
  if (yes('selfdestruct')) flags.push('Selfdestruct');
  if (yes('owner_change_balance')) flags.push('Vlastník mení zostatky');
  if (yes('is_blacklisted') && yes('is_mintable')) flags.push('Blacklist + mint');
  if (String(r.is_open_source ?? '') === '0') flags.push('Neoverený kontrakt');
  const dex = Array.isArray(r.dex) ? (r.dex as Array<{ liquidity?: unknown }>) : [];
  const liq = dex.length ? dex.reduce((s, d) => s + (num(d.liquidity) ?? 0), 0) : null;
  return { status: flags.length ? 'FAIL' : 'PASS', flags, source: 'GoPlus', liquidityUsd: liq !== null ? r2(liq) : null };
}

/** Issuer controls that are standard for regulated tokenized stocks (xStocks / Backed) — not a scam signal there. */
const ISSUER_EXPECTED_RISKS = [/mint authority/i, /freeze authority/i, /permanent (control|delegate)/i, /top 10 holders/i, /single holder/i, /high ownership/i, /mutable metadata/i];

/**
 * RugCheck /report/summary. `danger` risks fail. With `issuerTokenized` (verified xStock mint) the
 * issuer's standard mint/freeze/permanent-delegate controls are accepted; every other danger still fails.
 */
export function parseRugCheck(r: Record<string, unknown> | null | undefined, opts?: { issuerTokenized?: boolean }): SecurityReport {
  if (!r || typeof r !== 'object') return { status: 'UNKNOWN', flags: ['RugCheck bez dát'], source: 'RugCheck', liquidityUsd: null };
  const risks = Array.isArray(r.risks) ? (r.risks as Array<{ name?: string; level?: string }>) : [];
  const issuer = opts?.issuerTokenized === true;
  const flags = risks
    .filter((x) => x.level === 'danger')
    .map((x) => String(x.name ?? 'Riziko'))
    .filter((name) => !(issuer && ISSUER_EXPECTED_RISKS.some((re) => re.test(name))));
  const norm = num(r.score_normalised);
  if (!issuer && norm !== null && norm >= 50) flags.push(`RugCheck skóre ${norm}/100`);
  if (r.rugged === true) flags.push('Rugged');
  return { status: flags.length ? 'FAIL' : 'PASS', flags, source: issuer ? 'xStocks issuer' : 'RugCheck', liquidityUsd: null };
}

// ── Valuation & scoring ───────────────────────────────────────────────────────

export type TechnicalState = 'DOWNTREND' | 'BASING' | 'UPTREND' | 'OVERHEATED' | 'UNKNOWN';

export interface Valuation {
  method: 'GRAHAM_OWNER_EARNINGS' | 'GRAHAM_EPS' | 'TREND_VALUE_PROXY' | 'NONE';
  /** Phase 7 — real P/E and ROE for tokenized stocks (null when not applicable) */
  pe?: number | null;
  roePct?: number | null;
  intrinsicPriceUsd: number | null;
  marginOfSafetyPct: number | null;
  entryPriceUsd: number | null;
  distanceToEntryPct: number | null;
  fundamentalsScore: number; // 0–100
  technicalScore: number; // 0–100
  technicalState: TechnicalState;
  score: number; // 0–100
  noteSk: string;
}

export function technicalState(c: Pick<DiscoveryCandidate, 'change30dPct' | 'change1yPct' | 'athChangePct'>): TechnicalState {
  const m = c.change30dPct, y = c.change1yPct;
  if (m === null && y === null) return 'UNKNOWN';
  if ((m ?? 0) > 40 || (y ?? 0) > 200) return 'OVERHEATED';
  if ((m ?? 0) < -15 && (y ?? 0) < 0) return 'DOWNTREND';
  if ((m ?? 0) >= 0 && (y ?? 0) >= 0) return 'UPTREND';
  return 'BASING';
}

const TECH_SCORE: Record<TechnicalState, number> = { BASING: 80, UPTREND: 70, DOWNTREND: 35, OVERHEATED: 20, UNKNOWN: 40 };

export function valueCandidate(c: DiscoveryCandidate): Valuation {
  const tState = technicalState(c);
  const technicalScore = TECH_SCORE[tState];
  let intrinsic: number | null = null;
  let method: Valuation['method'] = 'NONE';
  let fundamentals = 0;
  let noteSk = 'Chýbajú fundamenty — nehodnotené';

  if (c.assetClass === 'CRYPTO' && c.ownerEarningsUsd && c.ownerEarningsUsd > 0 && c.marketCapUsd && c.priceUsd) {
    // Conservative (Buffett): value the fully diluted supply, credit at most 10 % growth.
    const cap = Math.max(c.marketCapUsd, c.fdvUsd ?? 0);
    const g = clamp(c.earningsGrowthPct ?? 0, 0, 10);
    const pe = cap / c.ownerEarningsUsd;
    if (pe < MIN_SANE_PE || c.marketCapUsd < MIN_MCAP_USD) {
      return { method: 'GRAHAM_OWNER_EARNINGS', intrinsicPriceUsd: null, marginOfSafetyPct: null, entryPriceUsd: null, distanceToEntryPct: null, fundamentalsScore: 0, technicalScore, technicalState: tState, score: 0, noteSk: pe < MIN_SANE_PE ? `Podozrivé dáta (P/E ${r2(pe)}×)` : 'Príliš malá kapitalizácia' };
    }
    intrinsic = ((c.ownerEarningsUsd * (8.5 + 2 * g)) / cap) * c.priceUsd;
    method = 'GRAHAM_OWNER_EARNINGS';
    fundamentals += pe <= 10 ? 45 : pe <= 20 ? 35 : pe <= 40 ? 20 : 5;
    fundamentals += c.ownerEarningsUsd >= 50e6 ? 25 : c.ownerEarningsUsd >= 10e6 ? 18 : 8;
    fundamentals += (c.earningsGrowthPct ?? -1) >= 0 ? 15 : 5;
    const dil = c.fdvUsd && c.marketCapUsd ? c.fdvUsd / c.marketCapUsd : null;
    fundamentals += dil === null ? 5 : dil <= 1.3 ? 15 : dil <= 2 ? 8 : 0;
    noteSk = `Graham: P/E ${r2(pe)}× (FDV) · rast ${r2(g)} %`;
  } else if (c.assetClass === 'TOKENIZED_STOCK' && typeof c.epsTtm === 'number' && Number.isFinite(c.epsTtm) && c.priceUsd) {
    const roe = typeof c.roePct === 'number' && Number.isFinite(c.roePct) ? c.roePct : null;
    const roeTxt = roe === null ? 'ROE —' : `ROE ${Math.round(roe)} %`;
    if (c.epsTtm <= 0) {
      return { method: 'GRAHAM_EPS', pe: null, roePct: roe, intrinsicPriceUsd: null, marginOfSafetyPct: null, entryPriceUsd: null, distanceToEntryPct: null, fundamentalsScore: 0, technicalScore, technicalState: tState, score: 0, noteSk: `Graham/Buffett: P/E — (strata) · ${roeTxt}` };
    }
    const pe = c.priceUsd / c.epsTtm;
    const g = clamp(c.epsGrowth5yPct ?? 0, 0, 10);
    intrinsic = c.epsTtm * (8.5 + 2 * g);
    method = 'GRAHAM_EPS';
    fundamentals = 10;
    fundamentals += pe <= 15 ? 40 : pe <= 25 ? 30 : pe <= 40 ? 20 : 8;
    fundamentals += roe === null ? 8 : roe >= 20 ? 30 : roe >= 15 ? 22 : roe >= 8 ? 12 : 4;
    fundamentals += (c.epsGrowth5yPct ?? -1) >= 0 ? 15 : 5;
    noteSk = `Graham/Buffett: P/E ${pe.toFixed(1)}× · ${roeTxt}`;
    const mos = (1 - c.priceUsd / intrinsic) * 100;
    const entry = intrinsic * (1 - MARGIN_OF_SAFETY);
    return {
      method,
      pe: r2(pe),
      roePct: roe,
      intrinsicPriceUsd: sig(intrinsic),
      marginOfSafetyPct: r2(mos),
      entryPriceUsd: sig(entry),
      distanceToEntryPct: r2((c.priceUsd / entry - 1) * 100),
      fundamentalsScore: clamp(Math.round(fundamentals), 0, 100),
      technicalScore,
      technicalState: tState,
      score: Math.round(clamp(fundamentals, 0, 100) * 0.7 + technicalScore * 0.3),
      noteSk,
    };
  } else if (c.assetClass !== 'CRYPTO' && c.trendValueUsd && c.priceUsd) {
    intrinsic = c.trendValueUsd;
    method = 'TREND_VALUE_PROXY';
    fundamentals = c.assetClass === 'TOKENIZED_ETF' ? 75 : c.assetClass === 'TOKENIZED_COMMODITY' ? 70 : 60;
    noteSk = c.assetClass === 'TOKENIZED_STOCK' ? 'Fallback: 5R medián ceny' : 'Valuácia: 5R medián ceny';
  }

  if (intrinsic === null || !c.priceUsd) {
    return { method, intrinsicPriceUsd: null, marginOfSafetyPct: null, entryPriceUsd: null, distanceToEntryPct: null, fundamentalsScore: 0, technicalScore, technicalState: tState, score: 0, noteSk };
  }
  const mos = (1 - c.priceUsd / intrinsic) * 100;
  const entry = intrinsic * (1 - MARGIN_OF_SAFETY);
  const dist = (c.priceUsd / entry - 1) * 100;
  const score = Math.round(clamp(fundamentals, 0, 100) * 0.7 + technicalScore * 0.3);
  return {
    method,
    intrinsicPriceUsd: sig(intrinsic),
    marginOfSafetyPct: r2(mos),
    entryPriceUsd: sig(entry),
    distanceToEntryPct: r2(dist),
    fundamentalsScore: clamp(Math.round(fundamentals), 0, 100),
    technicalScore,
    technicalState: tState,
    score,
    noteSk,
  };
}

export function roleFor(c: DiscoveryCandidate, v: Valuation): { category: AssetCategory; roleSk: string; baseCapPct: number } {
  if (c.assetClass === 'TOKENIZED_ETF') return { category: 'VAULT_PERMANENT', roleSk: 'Stabilita · ETF', baseCapPct: 6 };
  if (c.assetClass === 'TOKENIZED_COMMODITY') return { category: 'VAULT_PERMANENT', roleSk: 'Stabilita · komodita', baseCapPct: 5 };
  if (c.assetClass === 'TOKENIZED_STOCK') return { category: 'SATELLITE', roleSk: 'Satelit · akcia', baseCapPct: 4 };
  if ((c.marketCapUsd ?? 0) >= 1e9 && v.score >= 70) return { category: 'SATELLITE', roleSk: 'Satelit · krypto', baseCapPct: 5 };
  return { category: 'HIGH_BETA', roleSk: 'High-Beta · krypto', baseCapPct: 3 };
}

// ── Watchlist ─────────────────────────────────────────────────────────────────

export type WatchStage = 'WATCH' | 'NEAR_ENTRY';
export interface WatchItem {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  network: NetworkId;
  address: string | null;
  category: AssetCategory;
  roleSk: string;
  baseCapPct: number;
  score: number;
  priceUsd: number;
  entryPriceUsd: number;
  distanceToEntryPct: number;
  marginOfSafetyPct: number;
  noteSk: string;
  security: SecurityReport;
  geckoId?: string | null;
  stage: WatchStage;
  addedAt: string;
  updatedAt: string;
}

export interface Evaluated {
  c: DiscoveryCandidate;
  v: Valuation;
  sec: SecurityReport;
}

export interface WatchlistDiff {
  next: WatchItem[];
  added: string[];
  removed: Array<{ id: string; symbol: string; reasonSk: string }>;
}

function liquidityOf(e: Evaluated): number | null {
  return e.sec.liquidityUsd ?? e.c.liquidityUsd;
}

/**
 * Auto add: quality (score ≥ 60), security PASS, liquidity ≥ $250k. Stage WATCH when the price is still
 * > 5 % above entry ("Čaká na cenu"), NEAR_ENTRY when inside the zone. Max 12 items (best score first).
 * Auto remove: score < 50, security FAIL, liquidity < $250k. Missing data → keep last known (no churn).
 * Held assets are never added (they belong to the portfolio).
 */
export function reconcileWatchlist(prev: readonly WatchItem[], evaluated: readonly Evaluated[], heldIds: ReadonlySet<string>, nowIso: string): WatchlistDiff {
  const byId = new Map(evaluated.map((e) => [e.c.id, e]));
  const next: WatchItem[] = [];
  const removed: WatchlistDiff['removed'] = [];
  const added: string[] = [];
  const toItem = (e: Evaluated, base?: WatchItem): WatchItem => {
    const role = roleFor(e.c, e.v);
    return {
      id: e.c.id,
      symbol: e.c.symbol,
      name: e.c.name,
      assetClass: e.c.assetClass,
      network: e.c.network,
      address: e.c.address,
      ...role,
      score: e.v.score,
      priceUsd: e.c.priceUsd!,
      entryPriceUsd: e.v.entryPriceUsd!,
      distanceToEntryPct: e.v.distanceToEntryPct!,
      marginOfSafetyPct: e.v.marginOfSafetyPct!,
      noteSk: e.v.noteSk,
      security: e.sec,
      geckoId: e.c.geckoId ?? null,
      stage: e.v.distanceToEntryPct! <= NEAR_ENTRY_PCT ? 'NEAR_ENTRY' : 'WATCH',
      addedAt: base?.addedAt ?? nowIso,
      updatedAt: nowIso,
    };
  };
  for (const w of prev) {
    if (heldIds.has(w.id)) continue; // moved to portfolio by Auto-Sync
    // Phase 7: hard DCA network allow-list (Ethereum L1 banned) — visible removal, never silent
    if (!isDcaNetworkAllowed(w.network)) {
      removed.push({ id: w.id, symbol: w.symbol, reasonSk: dcaNetworkBanReason(w.network) });
      continue;
    }
    const e = byId.get(w.id);
    if (!e || e.v.distanceToEntryPct === null) {
      next.push(w); // no fresh data → keep last known
      continue;
    }
    const liq = liquidityOf(e);
    const reason =
      e.sec.status === 'FAIL'
        ? `Bezpečnosť: ${e.sec.flags.join(', ')}`
        : e.v.score < REMOVE_SCORE
          ? `Skóre kleslo na ${e.v.score}`
          : liq !== null && liq < MIN_LIQUIDITY_USD
            ? `Nízka likvidita $${Math.round(liq).toLocaleString('en-US')}`
            : null;
    if (reason) removed.push({ id: w.id, symbol: w.symbol, reasonSk: reason });
    else next.push(toItem(e, w));
  }
  const present = new Set(next.map((w) => w.id));
  for (const e of evaluated) {
    if (present.has(e.c.id) || heldIds.has(e.c.id)) continue;
    if (!isDcaNetworkAllowed(e.c.network)) continue; // Phase 7: never list a DCA candidate on Ethereum L1
    const liq = liquidityOf(e);
    if (e.sec.status !== 'PASS' || e.v.score < MIN_SCORE || e.v.distanceToEntryPct === null) continue;
    if (liq === null || liq < MIN_LIQUIDITY_USD) continue;
    // expensive (> 5 %) → WATCH; already in the entry zone → NEAR_ENTRY (promotion candidate)
    next.push(toItem(e));
    added.push(e.c.id);
  }
  next.sort((a, b) => b.score - a.score || a.distanceToEntryPct - b.distanceToEntryPct);
  const kept = next.slice(0, MAX_WATCHLIST);
  const keptIds = new Set(kept.map((w) => w.id));
  return { next: kept, added: added.filter((id) => keptIds.has(id)), removed };
}

// ── Promotion (NEAR_ENTRY → buy order) ───────────────────────────────────────

export interface TrimSource {
  symbol: string;
  category: AssetCategory;
  /** higher = hotter (e.g. 30d change or share over cap) */
  heat: number;
  pnlPct: number | null;
  trimmableUsd: number;
}

export interface PromotionContext {
  macroGateOpen: boolean;
  activePositions: number;
  weeklyFreeUsd: number;
  susdsAmmoUsd: number;
  trimSources: readonly TrimSource[];
  ticketUsd: number;
}

export type PromotionStatus = 'PROMOTED' | 'QUIET_MODE' | 'NO_SLOT' | 'WAIT_CAPITAL';
export interface Promotion {
  id: string;
  status: PromotionStatus;
  capitalSource: 'WEEKLY' | 'SUSDS' | 'TRIM' | null;
  trimFrom: string | null;
  amountUsd: number;
  labelSk: string;
}

export function planPromotions(items: readonly WatchItem[], ctx: PromotionContext): Promotion[] {
  let weekly = Math.max(0, ctx.weeklyFreeUsd);
  let ammo = Math.max(0, ctx.susdsAmmoUsd);
  let slots = ctx.activePositions;
  const trims = ctx.trimSources.map((t) => ({ ...t }));
  const out: Promotion[] = [];
  const ticket = Math.max(0, ctx.ticketUsd);
  for (const w of [...items].filter((i) => i.stage === 'NEAR_ENTRY' && isDcaNetworkAllowed(i.network)).sort((a, b) => b.score - a.score)) {
    const base = { id: w.id, capitalSource: null, trimFrom: null, amountUsd: 0 } as const;
    if (!ctx.macroGateOpen && w.assetClass === 'CRYPTO') {
      out.push({ ...base, status: 'QUIET_MODE', labelSk: 'Tichý režim (pod 200W SMA) — altcoin sa nepovyšuje' });
      continue;
    }
    if (slots >= SLOT_HARD_CAP || (slots >= SLOT_SOFT_CAP && w.score < 80)) {
      out.push({ ...base, status: 'NO_SLOT', labelSk: `Žiadny voľný slot (${slots}/${slots >= SLOT_HARD_CAP ? SLOT_HARD_CAP : SLOT_SOFT_CAP})` });
      continue;
    }
    if (ticket > 0 && weekly >= ticket) {
      weekly -= ticket;
      slots += 1;
      out.push({ ...base, status: 'PROMOTED', capitalSource: 'WEEKLY', amountUsd: r2(ticket), labelSk: 'Nákup z týždenného vkladu' });
      continue;
    }
    if (ticket > 0 && ammo >= ticket) {
      ammo -= ticket;
      slots += 1;
      out.push({ ...base, status: 'PROMOTED', capitalSource: 'SUSDS', amountUsd: r2(ticket), labelSk: 'Nákup z sUSDS munície' });
      continue;
    }
    // Loss lock: only trim same-layer assets in profit
    const t = trims
      .filter((x) => x.category === w.category && (x.pnlPct ?? -1) > 0 && x.trimmableUsd >= ticket)
      .sort((a, b) => b.heat - a.heat)[0];
    if (ticket > 0 && t) {
      t.trimmableUsd -= ticket;
      slots += 1;
      out.push({ ...base, status: 'PROMOTED', capitalSource: 'TRIM', trimFrom: t.symbol, amountUsd: r2(ticket), labelSk: `Orez ${t.symbol} (v zisku) → nákup` });
      continue;
    }
    out.push({ ...base, status: 'WAIT_CAPITAL', labelSk: 'Čaká na kapitál' });
  }
  return out;
}

// ── Auto-Sync (wallet → portfolio) & removal lifecycle ───────────────────────

export interface WalletTokenLike {
  symbol: string;
  mintOrAddress: string;
  network: string;
  quantity: number;
  priceUsd: number;
  valueUsd: number;
}

export interface DynamicPosition {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  network: NetworkId;
  address: string | null;
  category: AssetCategory;
  roleSk: string;
  capPct: number;
  wacbUsd: number;
  quantity: number;
  lastPriceUsd: number;
  scoreAtAdd: number;
  addedAt: string;
  geckoId?: string | null;
}

const sameToken = (w: { address: string | null; symbol: string }, t: WalletTokenLike) =>
  w.address ? t.mintOrAddress.toLowerCase() === w.address.toLowerCase() : t.symbol.toUpperCase() === w.symbol.toUpperCase();

/** New watchlist token detected in a synced wallet (≥ $1) → portfolio position with WACB = detection price. */
export function autoSyncNewPositions(
  watch: readonly WatchItem[],
  wallet: readonly WalletTokenLike[],
  capFor: (w: WatchItem) => number,
  nowIso: string,
): DynamicPosition[] {
  const out: DynamicPosition[] = [];
  for (const w of watch) {
    const t = wallet.find((x) => sameToken(w, x) && x.valueUsd >= 1);
    if (!t) continue;
    out.push({
      id: w.id,
      symbol: w.symbol,
      name: w.name,
      assetClass: w.assetClass,
      network: w.network,
      address: w.address,
      category: w.category,
      roleSk: w.roleSk,
      capPct: r2(capFor(w)),
      wacbUsd: t.priceUsd > 0 ? t.priceUsd : w.priceUsd,
      quantity: t.quantity,
      lastPriceUsd: t.priceUsd > 0 ? t.priceUsd : w.priceUsd,
      scoreAtAdd: w.score,
      addedAt: nowIso,
      geckoId: w.geckoId ?? null,
    });
  }
  return out;
}

export interface PositionHealth {
  id: string;
  scoreNow: number | null;
  security: SecurityStatus;
  securityFlags: string[];
  vsBtc90dPct: number | null;
}

export interface RemovalSuggestion {
  id: string;
  symbol: string;
  reasonSk: string;
  targetSk: 'Core BTC' | 'sUSDS';
  pnlPct: number | null;
  realizesLoss: boolean;
  /** DISCOVERY = Auto-Sync position (removed after confirmation + balance < $1); CORE_ALT = base advisor altcoin */
  kind?: 'DISCOVERY' | 'CORE_ALT';
  vsBtc90dPct?: number | null;
}

export interface HeldAltcoin {
  symbol: string;
  valueUsd: number;
  pnlPct: number | null;
  vsBtc90dPct: number | null;
  /** strength 0–100 (discovery score) or null when unknown */
  score: number | null;
  weakFundamentals: boolean;
}

/** Base advisor altcoins: flag a long-term BTC bleeder without strong fundamentals (90D ≤ −25 %). */
export function suggestHeldAltcoinRemovals(held: readonly HeldAltcoin[]): RemovalSuggestion[] {
  return held
    .filter((h) => h.valueUsd >= 1 && isBtcBleeder(h.vsBtc90dPct, h.weakFundamentals ? 0 : h.score))
    .map((h) => ({
      id: `core:${h.symbol}`,
      symbol: h.symbol,
      reasonSk: `Krváca voči BTC (${r2(h.vsBtc90dPct!)} % za 90 d) · ${h.weakFundamentals ? 'slabé fundamenty' : h.score === null ? 'skóre nedostupné' : `skóre ${h.score}`}`,
      targetSk: 'Core BTC' as const,
      pnlPct: h.pnlPct === null ? null : r2(h.pnlPct),
      realizesLoss: (h.pnlPct ?? 0) < 0,
      kind: 'CORE_ALT' as const,
      vsBtc90dPct: h.vsBtc90dPct,
    }));
}

export function suggestRemovals(
  positions: readonly DynamicPosition[],
  health: ReadonlyMap<string, PositionHealth>,
  bestWaitingScore: number | null,
  slotsFull: boolean,
): RemovalSuggestion[] {
  const out: RemovalSuggestion[] = [];
  const weakest = [...positions].sort((a, b) => (health.get(a.id)?.scoreNow ?? a.scoreAtAdd) - (health.get(b.id)?.scoreNow ?? b.scoreAtAdd))[0];
  for (const p of positions) {
    const h = health.get(p.id);
    const pnlPct = p.wacbUsd > 0 ? r2((p.lastPriceUsd / p.wacbUsd - 1) * 100) : null;
    let reason: string | null = null;
    let target: RemovalSuggestion['targetSk'] = 'Core BTC';
    if (h?.security === 'FAIL') {
      reason = `Bezpečnostný flag: ${h.securityFlags.join(', ')}`;
      target = 'sUSDS';
    } else if (h?.scoreNow !== null && h?.scoreNow !== undefined && h.scoreNow < REMOVE_SCORE) reason = `Stráca tézu (skóre ${h.scoreNow})`;
    else if (h && isBtcBleeder(h.vsBtc90dPct, h.scoreNow)) reason = `Krváca voči BTC (${r2(h.vsBtc90dPct!)} % za 90 d) · ${h.scoreNow === null ? 'skóre nedostupné' : `skóre ${h.scoreNow}`}`;
    else if (slotsFull && weakest?.id === p.id && bestWaitingScore !== null && bestWaitingScore >= (h?.scoreNow ?? p.scoreAtAdd) + 20)
      reason = `Slot pre výrazne lepšieho kandidáta (skóre ${bestWaitingScore})`;
    if (reason) out.push({ id: p.id, symbol: p.symbol, reasonSk: reason, targetSk: target, pnlPct, realizesLoss: (pnlPct ?? 0) < 0, kind: 'DISCOVERY', vsBtc90dPct: h?.vsBtc90dPct ?? null });
  }
  return out;
}

export interface RemovalConfirmation {
  id: string;
  confirmedAt: string;
  exitPriceUsd: number;
  quantity: number;
}

/**
 * Removal only after BOTH: user confirmed AND the synced wallet balance fell below $1.
 * Realized PnL = qty × (exit price at confirmation − WACB). Never removes anything otherwise.
 */
export function finalizeRemovals(
  positions: readonly DynamicPosition[],
  confirmations: readonly RemovalConfirmation[],
  walletValueUsd: (p: DynamicPosition) => number | null,
): { remaining: DynamicPosition[]; removed: Array<{ position: DynamicPosition; realizedPnlUsd: number }> } {
  const conf = new Map(confirmations.map((c) => [c.id, c]));
  const remaining: DynamicPosition[] = [];
  const removed: Array<{ position: DynamicPosition; realizedPnlUsd: number }> = [];
  for (const p of positions) {
    const c = conf.get(p.id);
    const v = walletValueUsd(p);
    if (c && v !== null && v < 1) removed.push({ position: p, realizedPnlUsd: r2(c.quantity * (c.exitPriceUsd - p.wacbUsd)) });
    else remaining.push(p);
  }
  return { remaining, removed };
}
