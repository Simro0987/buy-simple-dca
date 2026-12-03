import { useEffect, useMemo, useState } from 'react';
import { PlusCircle, X } from 'lucide-react';
import {
  ADVISOR_ASSETS,
  type AdvisorSymbol,
  type MarketCache,
} from '@/lib/advisorAssets';
import { parseFlexibleNumber } from '@/lib/portfolioImport';
import { formatUsd } from '@/components/advisor/formatters';
import { formatStrictAdvisorNetwork } from '@/components/advisor/TerminalPrimitives';

interface Props {
  open: boolean;
  onClose: () => void;
  activeDcaSymbols: AdvisorSymbol[];
  market: MarketCache | null;
  onConfirm: (params: {
    symbol: AdvisorSymbol;
    quantity: number;
    avgBuyPriceUsd: number;
    executedAtIso: string;
    btcPriceAtTx: number;
    includeInBenchmark: boolean;
    note: string;
  }) => Promise<void>;
}

export function ManualTokenEntryModal({
  open,
  onClose,
  activeDcaSymbols,
  market,
  onConfirm,
}: Props) {
  const selectableAssets = useMemo(() => {
    const activeSet = new Set(activeDcaSymbols);
    return ADVISOR_ASSETS.filter(
      (a) =>
        activeSet.has(a.symbol) ||
        a.category === 'VAULT_AMMO' ||
        a.category === 'VAULT_PERMANENT',
    );
  }, [activeDcaSymbols]);

  const [symbol, setSymbol] = useState<AdvisorSymbol>('BTC');
  const [qtyStr, setQtyStr] = useState('');
  const [avgPriceStr, setAvgPriceStr] = useState('');
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [btcPriceStr, setBtcPriceStr] = useState('');
  const [includeInBenchmark, setIncludeInBenchmark] = useState(true);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const liveBtcPrice = market?.btc_price_usd ?? 0;

  useEffect(() => {
    if (!open) return;
    const spot = market?.payload?.assets?.[symbol]?.price_usd ?? (symbol === 'BTC' ? liveBtcPrice : null);
    setQtyStr('');
    setAvgPriceStr(spot && spot > 0 ? String(Number(spot.toFixed(spot >= 100 ? 2 : 4))) : '');
    setDateStr(new Date().toISOString().slice(0, 10));
    setBtcPriceStr(liveBtcPrice > 0 ? String(Number(liveBtcPrice.toFixed(2))) : '');
    setIncludeInBenchmark(true);
    setNote('');
  }, [open, symbol, market, liveBtcPrice]);

  if (!open) return null;

  const handleSymbolChange = (nextSym: AdvisorSymbol) => {
    setSymbol(nextSym);
    const spot = market?.payload?.assets?.[nextSym]?.price_usd ?? (nextSym === 'BTC' ? liveBtcPrice : null);
    if (spot && spot > 0) {
      setAvgPriceStr(String(Number(spot.toFixed(spot >= 100 ? 2 : 4))));
    }
  };

  const qty = parseFlexibleNumber(qtyStr);
  const avgPrice = parseFlexibleNumber(avgPriceStr);
  const btcAtTx = parseFlexibleNumber(btcPriceStr);
  const totalUsd = Number.isFinite(qty) && Number.isFinite(avgPrice) && qty > 0 && avgPrice > 0 ? qty * avgPrice : 0;
  const effectiveBtcAtTx = Number.isFinite(btcAtTx) && btcAtTx > 0 ? btcAtTx : liveBtcPrice || avgPrice || 1;
  const isValid = totalUsd > 0 && effectiveBtcAtTx > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    setSaving(true);
    try {
      const executedAtIso = dateStr ? new Date(`${dateStr}T12:00:00.000Z`).toISOString() : new Date().toISOString();
      await onConfirm({
        symbol,
        quantity: qty,
        avgBuyPriceUsd: avgPrice,
        executedAtIso,
        btcPriceAtTx: effectiveBtcAtTx,
        includeInBenchmark,
        note: note.trim() || `Manuálny zápis pozície (${symbol})`,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#0F131A]/95 backdrop-blur-xl border border-white/[0.08] p-4 sm:p-5 space-y-3.5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-sm font-bold text-white truncate">Zapísať tokeny s priemernou cenou</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-zinc-300">Aktívum</span>
            <select
              value={symbol}
              onChange={(e) => handleSymbolChange(e.target.value as AdvisorSymbol)}
              className="w-full rounded-xl bg-[#151922] border border-white/15 px-3 py-2.5 text-sm font-semibold text-white focus:outline-none focus:border-emerald-400"
            >
              {selectableAssets.map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.symbol} — {a.name} ({formatStrictAdvisorNetwork(a.network)})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-zinc-300">Množstvo ({symbol})</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0,15"
                value={qtyStr}
                onChange={(e) => setQtyStr(e.target.value)}
                required
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value text-white focus:outline-none focus:border-emerald-400"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-zinc-300">Priemerná nákupná cena ($)</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="62500"
                value={avgPriceStr}
                onChange={(e) => setAvgPriceStr(e.target.value)}
                required
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value text-white focus:outline-none focus:border-emerald-400"
              />
            </label>
          </div>

          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center justify-between text-xs">
            <span className="text-emerald-200">Celková hodnota nákupu</span>
            <span className="font-extrabold text-white data-value">{formatUsd(totalUsd, 2)}</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-zinc-300">Dátum nákupu</span>
              <input
                type="date"
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs data-value text-white focus:outline-none focus:border-emerald-400"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-zinc-300">Cena BTC v čase nákupu ($)</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder="60000"
                value={btcPriceStr}
                onChange={(e) => setBtcPriceStr(e.target.value)}
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs data-value text-white focus:outline-none focus:border-emerald-400"
              />
            </label>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl bg-white/[0.03] border border-white/10 p-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={includeInBenchmark}
              onChange={(e) => setIncludeInBenchmark(e.target.checked)}
              className="mt-0.5 accent-emerald-500"
            />
            <span className="text-[11px] text-zinc-200 leading-snug">
              <strong>Započítať do 100 % BTC Benchmarku</strong>
              <span className="block text-[10px] text-zinc-400">
                Vypni pri zápise historického počiatočného zostatku bez skreslenia DCA benchmarku.
              </span>
            </span>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-zinc-300">Poznámka (voliteľná)</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="napr. Existujúca pozícia z Cold Storage"
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300"
            >
              Zrušiť
            </button>
            <button
              type="submit"
              disabled={saving || !isValid}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs disabled:opacity-40"
            >
              {saving ? 'Ukladám…' : 'Zapísať do portfólia'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
