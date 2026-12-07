// Phase 1 — Smart Timing (weekend / NYSE closed warnings for stocks & ETF tokens).

export interface SmartTiming {
  nyseOpen: boolean;
  weekend: boolean;
  level: 'OK' | 'WAIT';
  messageSk: string;
}

/** Fixed-date NYSE full-day holidays (observed) for 2026–2027. */
const NYSE_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03',
  '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05',
  '2027-09-06', '2027-11-25', '2027-12-24',
]);

function nyParts(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { weekday: g('weekday'), date: `${g('year')}-${g('month')}-${g('day')}`, minutes: Number(g('hour')) % 24 * 60 + Number(g('minute')) };
}

export function evaluateSmartTiming(now = new Date()): SmartTiming {
  const p = nyParts(now);
  const weekend = p.weekday === 'Sat' || p.weekday === 'Sun';
  const holiday = NYSE_HOLIDAYS.has(p.date);
  const inHours = p.minutes >= 9 * 60 + 30 && p.minutes < 16 * 60;
  const nyseOpen = !weekend && !holiday && inHours;
  let messageSk = 'NYSE otvorená — akcie/ETF (SPYx, BRK.Bx, GLDx, MSTRx) môžeš kúpiť teraz.';
  if (weekend) messageSk = 'Víkend — NYSE zatvorená. Akcie/ETF tokeny kúp až v pondelok 15:30–22:00 (SEČ); krypto môžeš.';
  else if (holiday) messageSk = 'Burzový sviatok — NYSE zatvorená. Akcie/ETF tokeny odlož; krypto môžeš.';
  else if (!inHours) messageSk = 'NYSE zatvorená — akcie/ETF tokeny kúp počas 15:30–22:00 (SEČ), mimo hodín sú širšie spready.';
  return { nyseOpen, weekend, level: nyseOpen ? 'OK' : 'WAIT', messageSk };
}
