// Phase 1 — "ČO ROBIŤ DNES" verdict: 1 line + 2–3 short WHY bullets, derived from engine outputs.

export interface TodayInput {
  gateOpen: boolean;
  gateEvaluated: boolean;
  sBtc: number;
  zoneTitleSk: string;
  weeklyBudgetUsd: number;
  mstrxReasonSk: string | null;
  smartTimingWait: boolean;
  nearLiquidation: boolean;
  borrowBrake: boolean;
  rotationsCount: number;
  btcOnly: boolean;
  /** Phase 8.5 — crypto engine budget (headline uses it instead of the full weekly deposit) */
  cryptoBudgetUsd?: number | null;
}

export interface TodayVerdict {
  tone: 'red' | 'amber' | 'emerald' | 'sky';
  verdictSk: string;
  whySk: string[];
}

export function buildTodayVerdict(i: TodayInput): TodayVerdict {
  const why: string[] = [];
  const s = i.sBtc.toFixed(1);
  if (i.nearLiquidation) {
    return {
      tone: 'red',
      verdictSk: 'Najprv chráň páku: dopln kolaterál alebo splať dlh.',
      whySk: ['Cena je do 15 % od likvidačnej ceny.', 'Nové nákupy až po znížení LTV.'],
    };
  }
  let verdictSk: string;
  let tone: TodayVerdict['tone'] = 'sky';
  const budget = `$${Math.round(i.cryptoBudgetUsd ?? i.weeklyBudgetUsd)}`;
  if (!i.gateEvaluated) {
    verdictSk = 'Over dáta — chýba cena BTC alebo 200W SMA.';
    tone = 'amber';
    why.push('Bez KROKU 0 nevyhodnocujem ďalšie kroky.');
  } else if (!i.gateOpen || i.btcOnly) {
    verdictSk = `Kúp BTC za ${budget} (100 % Core).`;
    tone = 'emerald';
    why.push(i.btcOnly ? 'Režim BTC ONLY.' : 'BTC je pod 200W SMA — makro brána zatvorená.');
  } else if (i.sBtc >= 65) {
    verdictSk = `DCA ${budget} s brzdou, nové požičiavanie vypnuté.`;
    tone = 'amber';
    why.push(`Cyklus je horúci (S_BTC ${s}).`);
  } else {
    verdictSk = `Rozdeľ ${budget} podľa Core-Satellite váh.`;
    tone = 'emerald';
    why.push('BTC nad 200W SMA — brána otvorená.');
  }
  why.push(`S_BTC ${s} · ${i.zoneTitleSk}.`);
  if (i.borrowBrake) why.push('Úroková/cyklická brzda páky aktívna.');
  else if (i.rotationsCount > 0) why.push(`${i.rotationsCount}× rotácia ziskov spĺňa všetky 3 podmienky.`);
  else if (i.smartTimingWait) why.push('Akcie/ETF počkaj na otvorenú NYSE.');
  else if (i.mstrxReasonSk) why.push(`MSTRx: ${i.mstrxReasonSk}`);
  return { tone, verdictSk, whySk: why.slice(0, 3) };
}
