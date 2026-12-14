import { useMemo, useState } from 'react';
import type { Advisor } from '@/components/phase1/usePhase1';
import type { usePhase8 } from '@/components/phase8/usePhase8';
import { useAnalysisData } from '@/hooks/usePhase10Data';
import { useRwaData } from '@/hooks/usePhase8Data';
import { valueRwa } from '@/lib/phase8/rwaEngine';
import { analyzeCrypto, analyzeStock, type Check } from '@/lib/phase10/analysis';

const DOT: Record<Check, string> = { OK: '🟢', WARN: '🟡', BAD: '🔴', NA: '⚪' };

function Src({ s }: { s: string }) {
  return <p className="text-[9px] text-zinc-500 break-words">Zdroj: {s}</p>;
}

/** Phase 10 — Analýza tab: Buffett/Munger checklist, pluses/risks, last quarter, 2–3 ticker compare; crypto fundamentals. */
export function AnalysisTab({ advisor, p8 }: { advisor: Advisor; p8: ReturnType<typeof usePhase8> }) {
  const data = useAnalysisData();
  const rwa = useRwaData();
  const [mode, setMode] = useState<'stocks' | 'crypto'>('stocks');
  const tokens = rwa.universe?.tokens ?? [];
  const stockTokens = tokens.filter((t) => t.assetClass === 'TOKENIZED_STOCK' || t.symbol === 'BRK.Bx');
  const [sel, setSel] = useState<string | null>(null);
  const [cmp, setCmp] = useState<string[]>([]);
  const current = sel ?? p8.rwaWatch[0]?.symbol ?? stockTokens[0]?.symbol ?? null;

  const analyses = useMemo(() => {
    const m = new Map<string, ReturnType<typeof analyzeStock>>();
    for (const t of stockTokens) {
      const px = rwa.livePx[t.symbol] ?? t.priceUsd;
      const v = valueRwa(t, px, rwa.macro);
      m.set(
        t.symbol,
        analyzeStock({
          symbol: t.symbol,
          f: data?.stocks?.[t.symbol] ?? null,
          mosPct: v.mosPct,
          entryPriceUsd: v.entryPriceUsd ?? null,
          priceUsd: px ?? null,
          valuationSourceSk: `${t.fundamentals?.source ?? 'n/a'} fundamenty + živá cena · ${(rwa.universe?.generatedAt ?? '').slice(0, 10) || 'dátum n/a'}`,
        }),
      );
    }
    return m;
  }, [stockTokens, rwa.livePx, rwa.macro, rwa.universe, data]);

  const heldCrypto = useMemo(() => {
    const held = advisor.portfolio.dcaHoldings.filter((h) => h.quantity > 0).map((h) => h.asset.symbol as string);
    const base = ['BTC', 'wstETH', 'SOL', ...held];
    return [...new Set(base)];
  }, [advisor.portfolio.dcaHoldings]);
  const [ccmp, setCcmp] = useState<string[]>([]);

  const a = current ? analyses.get(current) : null;
  const toggle = (list: string[], set: (x: string[]) => void, s: string) => {
    if (list.includes(s)) set(list.filter((x) => x !== s));
    else if (list.length < 3) set([...list, s]);
  };

  const chip = (active: boolean) => `px-2 py-1 rounded-md text-[10px] border whitespace-nowrap ${active ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'border-white/10 text-zinc-400'}`;

  return (
    <section data-testid="analysis-tab" className="oled-card p-3 space-y-3 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-zinc-100">Analýza · fundamenty</h2>
        <div className="inline-flex rounded-lg bg-black/40 border border-white/10 p-0.5">
          {(['stocks', 'crypto'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} className={`px-2 py-1 rounded-md text-[10px] font-semibold ${mode === m ? 'bg-emerald-500 text-black' : 'text-zinc-400'}`}>
              {m === 'stocks' ? 'Akcie / RWA' : 'Krypto'}
            </button>
          ))}
        </div>
      </div>
      {!data && <p className="text-[10px] text-zinc-500">Fundamenty sa načítavajú alebo nie sú dostupné — chýbajúce hodnoty = n/a.</p>}

      {mode === 'stocks' && (
        <>
          <div className="flex gap-1 overflow-x-auto pb-1 max-w-full">
            {stockTokens.map((t) => (
              <button key={t.symbol} type="button" onClick={() => setSel(t.symbol)} className={chip(current === t.symbol)}>
                {t.symbol}
              </button>
            ))}
          </div>
          {a && (
            <div data-testid="analysis-stock" className="space-y-2">
              <p className="text-sm font-semibold text-white">{a.symbol} · Buffett/Munger checklist</p>
              <div className="space-y-1">
                {a.checklist.map((c) => (
                  <div key={c.key} className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-2 py-1.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 text-[11px]">
                      <span className="text-zinc-300 min-w-0 break-words">
                        {DOT[c.status]} {c.labelSk}
                      </span>
                      <span className="text-zinc-100 tabular text-right shrink-0 max-w-[45%] break-words">{c.valueSk}</span>
                    </div>
                    <p className="text-[10px] text-zinc-400 break-words tabular">{c.detailSk}</p>
                    <Src s={c.sourceSk} />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.04] p-2 min-w-0">
                  <p className="text-[10px] font-semibold text-emerald-300">Plusy</p>
                  {a.plusesSk.length ? a.plusesSk.map((p) => <p key={p} className="text-[10px] text-zinc-300 break-words">+ {p}</p>) : <p className="text-[10px] text-zinc-500">n/a</p>}
                </div>
                <div className="rounded-lg border border-rose-500/20 bg-rose-500/[0.04] p-2 min-w-0">
                  <p className="text-[10px] font-semibold text-rose-300">Riziká</p>
                  {a.risksSk.length ? a.risksSk.map((p) => <p key={p} className="text-[10px] text-zinc-300 break-words">− {p}</p>) : <p className="text-[10px] text-zinc-500">žiadne podľa pravidiel / n/a</p>}
                </div>
              </div>
              <div className="rounded-lg bg-white/[0.025] border border-white/[0.06] px-2 py-1.5">
                <p className="text-[10px] text-zinc-300 break-words tabular">Posledný kvartál: {a.quarterSk}</p>
                <Src s={a.quarterSourceSk} />
              </div>
            </div>
          )}

          <div data-testid="analysis-compare" className="space-y-1.5">
            <p className="text-[10px] font-semibold text-zinc-300">Porovnanie 2–3 tickerov</p>
            <div className="flex gap-1 overflow-x-auto pb-1">
              {stockTokens.map((t) => (
                <button key={t.symbol} type="button" onClick={() => toggle(cmp, setCmp, t.symbol)} className={chip(cmp.includes(t.symbol))}>
                  {t.symbol}
                </button>
              ))}
            </div>
            {cmp.length >= 2 ? (
              <div className="overflow-hidden rounded-lg border border-white/[0.06]">
                <table className="w-full table-fixed text-[10px] tabular">
                  <thead>
                    <tr className="text-zinc-400">
                      <th className="text-left px-1.5 py-1 w-[28%] font-medium">Metrika</th>
                      {cmp.map((s) => (
                        <th key={s} className="text-right px-1 py-1 font-semibold text-zinc-200 truncate">
                          {s}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(['moat', 'fcf', 'debt', 'mos'] as const).map((k) => (
                      <tr key={k} className="border-t border-white/[0.05]">
                        <td className="px-1.5 py-1 text-zinc-400 break-words">{analyses.get(cmp[0])?.checklist.find((c) => c.key === k)?.labelSk}</td>
                        {cmp.map((s) => {
                          const c = analyses.get(s)?.checklist.find((x) => x.key === k);
                          return (
                            <td key={s} className="px-1 py-1 text-right text-zinc-100 break-words">
                              {c ? `${DOT[c.status]} ${c.key === 'moat' ? '' : c.valueSk.replace(' TTM', '')}` : 'n/a'}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    <tr className="border-t border-white/[0.05]">
                      <td className="px-1.5 py-1 text-zinc-400">Tržby kv. r/r</td>
                      {cmp.map((s) => {
                        const y = data?.stocks?.[s]?.lastQuarter?.revenueYoYPct;
                        return (
                          <td key={s} className="px-1 py-1 text-right text-zinc-100">
                            {y === null || y === undefined ? 'n/a' : `${y >= 0 ? '+' : ''}${y.toFixed(1)} %`}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
                <p className="text-[9px] text-zinc-500 px-1.5 py-1">Zdroj: SEC EDGAR / Yahoo · {(data?.generatedAt ?? '').slice(0, 10) || 'n/a'} · MoS z RWA enginu</p>
              </div>
            ) : (
              <p className="text-[10px] text-zinc-500">Vyber 2–3 tickery.</p>
            )}
          </div>
        </>
      )}

      {mode === 'crypto' && (
        <div className="space-y-2" data-testid="analysis-crypto">
          {heldCrypto.map((sym) => {
            const c = analyzeCrypto(sym, data?.crypto?.[sym] ?? null, data?.generatedAt ?? null);
            return (
              <div key={sym} className="rounded-lg bg-white/[0.025] border border-white/[0.06] p-2 space-y-1 min-w-0">
                <p className="text-[11px] font-semibold text-white">{sym}</p>
                {c.metrics.map((m) => (
                  <div key={m.key} className="min-w-0">
                    <div className="flex items-start justify-between gap-2 text-[10px]">
                      <span className="text-zinc-400 min-w-0 break-words">{m.labelSk}</span>
                      <span className="text-zinc-100 tabular shrink-0">{m.valueSk}</span>
                    </div>
                    <Src s={m.sourceSk} />
                  </div>
                ))}
                {(c.plusesSk.length > 0 || c.risksSk.length > 0) && (
                  <p className="text-[10px] text-zinc-300 break-words">
                    {c.plusesSk.map((p) => `+ ${p}`).join(' ')} {c.risksSk.map((p) => `− ${p}`).join(' ')}
                  </p>
                )}
              </div>
            );
          })}
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold text-zinc-300">Porovnanie pozícií (2–3)</p>
            <div className="flex gap-1 overflow-x-auto pb-1">
              {Object.keys(data?.crypto ?? {}).map((s) => (
                <button key={s} type="button" onClick={() => toggle(ccmp, setCcmp, s)} className={chip(ccmp.includes(s))}>
                  {s}
                </button>
              ))}
            </div>
            {ccmp.length >= 2 && (
              <div className="overflow-hidden rounded-lg border border-white/[0.06]">
                <table className="w-full table-fixed text-[10px] tabular">
                  <thead>
                    <tr className="text-zinc-400">
                      <th className="text-left px-1.5 py-1 w-[34%] font-medium">Metrika</th>
                      {ccmp.map((s) => (
                        <th key={s} className="text-right px-1 py-1 text-zinc-200 truncate">
                          {s}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {analyzeCrypto(ccmp[0], data?.crypto?.[ccmp[0]], data?.generatedAt ?? null).metrics.map((m, idx) => (
                      <tr key={m.key} className="border-t border-white/[0.05]">
                        <td className="px-1.5 py-1 text-zinc-400 break-words">{m.labelSk}</td>
                        {ccmp.map((s) => (
                          <td key={s} className="px-1 py-1 text-right text-zinc-100 break-words">
                            {analyzeCrypto(s, data?.crypto?.[s], data?.generatedAt ?? null).metrics[idx].valueSk}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[9px] text-zinc-500 px-1.5 py-1">Zdroj: DefiLlama + CoinGecko · {(data?.generatedAt ?? '').slice(0, 10) || 'n/a'}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
