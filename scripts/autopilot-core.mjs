// Phase 10 — 7:00 Autopilot core (shared by the GitHub Action and the in-app Advisor). Plain JS, no dependencies.
// Public-data inputs only in the Action (S_BTC / cycle, macro, USDC / sUSDS peg, RWA universe opportunities);
// the app passes the same shape plus local portfolio data (broken theses).

export const DEPEG_USD = 0.992;
export const QUARANTINE_HOURS = 48;

export const CMD = {
  NONE: '🟢 ROZKAZ: ŽIADNA AKCIA.',
  BUY: '⚡ ROZKAZ: KÚP DNES / UPRAV.',
  VETO: '🔴 VETO / AKCIA',
};

/**
 * Depeg guard. USDC: price < $0.992. sUSDS is yield-bearing (price > $1 and rising), so its peg is checked on the
 * underlying USDS price < $0.992 and on sUSDS falling > 0.8 % within a day (ratio to previous price < 0.992).
 */
export function depegGuard(p) {
  const issues = [];
  if (typeof p.usdcUsd === 'number' && p.usdcUsd < DEPEG_USD) issues.push(`USDC $${p.usdcUsd.toFixed(4)} < $0.992`);
  if (typeof p.usdsUsd === 'number' && p.usdsUsd < DEPEG_USD) issues.push(`USDS (podklad sUSDS) $${p.usdsUsd.toFixed(4)} < $0.992`);
  if (typeof p.susdsUsd === 'number' && p.susdsUsd < DEPEG_USD) issues.push(`sUSDS $${p.susdsUsd.toFixed(4)} < $0.992`);
  if (typeof p.susdsUsd === 'number' && typeof p.susdsPrevUsd === 'number' && p.susdsPrevUsd > 0 && p.susdsUsd / p.susdsPrevUsd < DEPEG_USD) {
    issues.push(`sUSDS pokles ${((1 - p.susdsUsd / p.susdsPrevUsd) * 100).toFixed(2)} % za deň`);
  }
  return { depeg: issues.length > 0, issuesSk: issues, stablecoinsSafe: issues.length === 0 };
}

/**
 * Broken-thesis quarantine: a sell command is allowed only after the thesis has been broken for ≥ 48 h.
 * state: { [symbol]: iso timestamp when first detected broken } — persisted by the caller (localStorage in app,
 * public/data/autopilot.json in the Action; only symbols + timestamps, nothing sensitive).
 */
export function updateQuarantine(prev, brokenSymbols, nowMs) {
  const next = {};
  const sellAllowed = [];
  const quarantined = [];
  for (const s of brokenSymbols) {
    const since = prev?.[s] ?? new Date(nowMs).toISOString();
    next[s] = since;
    const hours = (nowMs - Date.parse(since)) / 3600000;
    if (hours >= QUARANTINE_HOURS) sellAllowed.push(s);
    else quarantined.push({ symbol: s, hoursLeft: Math.max(0, Math.ceil(QUARANTINE_HOURS - hours)) });
  }
  return { state: next, sellAllowed, quarantined };
}

/**
 * input: {
 *   sBtc, buyTimerBuyNow (bool), opportunities: [{symbol, score}] ranked desc,
 *   ranking: [symbols] engine ranking (#1, #2...),
 *   peg: {usdcUsd, usdsUsd, susdsUsd, susdsPrevUsd},
 *   criticalSk: [strings] (e.g. liquidation risk),
 *   brokenTheses: [symbols], quarantinePrev, nowMs
 * }
 */
export function buildAutopilotCommand(input) {
  const now = input.nowMs ?? Date.now();
  const peg = depegGuard(input.peg ?? {});
  const q = updateQuarantine(input.quarantinePrev ?? {}, input.brokenTheses ?? [], now);
  const details = [];
  const ranking = input.ranking ?? [];
  let buyTarget = ranking[0] ?? null;
  let redirected = false;
  // stablecoin depeg → do not buy the depegged asset; redirect buys to #2 in the ranking
  if (peg.depeg && ranking.length >= 1) {
    const stableTop = /^(sUSDS|USDC|USDS)$/i.test(String(ranking[0]));
    if (stableTop && ranking[1]) {
      buyTarget = ranking[1];
      redirected = true;
    }
  }
  const critical = peg.depeg || (input.criticalSk ?? []).length > 0 || q.sellAllowed.length > 0;
  let command;
  if (critical) command = CMD.VETO;
  else if ((input.opportunities ?? []).length > 0 || input.buyTimerBuyNow) command = CMD.BUY;
  else command = CMD.NONE;

  if (peg.depeg) details.push(`Depeg: ${peg.issuesSk.join(' · ')} — stablecoiny nepoužívať na nové nákupy.`);
  for (const c of input.criticalSk ?? []) details.push(c);
  if (redirected) details.push(`Nákup presmerovaný na #2 v poradí: ${buyTarget}.`);
  for (const s of q.sellAllowed) details.push(`${s}: téza zlomená ≥ 48 h → príkaz na predaj / vyradenie na zváženie.`);
  for (const x of q.quarantined) details.push(`${x.symbol}: téza zlomená — karanténa, predaj najskôr o ${x.hoursLeft} h.`);
  if (command === CMD.BUY) {
    const opp = (input.opportunities ?? []).slice(0, 3).map((o) => o.symbol);
    if (opp.length) details.push(`Príležitosti: ${opp.join(', ')}.`);
    if (input.buyTimerBuyNow) details.push('Buy timer: kúp teraz.');
    if (buyTarget && !opp.length) details.push(`Cieľ: ${buyTarget}.`);
  }
  if (typeof input.sBtc === 'number') details.push(`S_BTC ${input.sBtc.toFixed(1)}.`);
  return { command, level: critical ? 'VETO' : command === CMD.BUY ? 'BUY' : 'NONE', detailsSk: details, buyTarget, redirected, depeg: peg.depeg, quarantine: q.state, sellAllowed: q.sellAllowed, quarantined: q.quarantined };
}

/** Text for notifications. */
export function formatAutopilotMessage(r, dateIso) {
  return [`7:00 Autopilot · ${dateIso.slice(0, 10)}`, r.command, ...r.detailsSk.map((d) => `• ${d}`)].join('\n');
}
