import { useEffect, useState } from 'react';
import { X, CheckCircle2 } from 'lucide-react';
import type { AdvisorSymbol } from '@/lib/advisorAssets';
import { formatPriceUsd, formatUsd } from '@/components/advisor/formatters';

export interface MarketBuyDraft {
  symbol: AdvisorSymbol;
  suggestedUsd: number;
  spotPriceUsd: number;
  deductFromReserveUsd?: number;
  note?: string;
}

interface Props {
  draft: MarketBuyDraft | null;
  onClose: () => void;
  onConfirm: (params: {
    symbol: AdvisorSymbol;
    quantity: number;
    priceUsd: number;
    totalUsd: number;
    deductFromReserveUsd?: number;
    note?: string;
  }) => Promise<void>;
}

export function RecordMarketBuyModal({ draft, onClose, onConfirm }: Props) {
  const [totalUsd, setTotalUsd] = useState('');
  const [priceUsd, setPriceUsd] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!draft) return;
    setTotalUsd(draft.suggestedUsd.toFixed(2));
    setPriceUsd(draft.spotPriceUsd > 0 ? String(Number(draft.spotPriceUsd.toFixed(4))) : '');
    setNote(draft.note ?? 'Market nákup (Advisor)');
  }, [draft]);

  if (!draft) return null;

  const usd = Number(totalUsd.replace(',', '.')) || 0;
  const px = Number(priceUsd.replace(',', '.')) || 0;
  const qty = usd > 0 && px > 0 ? usd / px : 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (usd <= 0 || px <= 0) return;
    setSaving(true);
    try {
      await onConfirm({
        symbol: draft.symbol,
        quantity: qty,
        priceUsd: px,
        totalUsd: usd,
        deductFromReserveUsd: draft.deductFromReserveUsd,
        note: note.trim() || 'Market nákup (Advisor)',
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-[#0B0D11] border border-white/15 rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 text-white shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <h3 className="text-base font-semibold">Zapísať Market nákup · {draft.symbol}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 mt-4">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Skutočná suma nákupu (USD)</span>
            <input
              type="number"
              step="any"
              min="0.01"
              required
              value={totalUsd}
              onChange={(e) => setTotalUsd(e.target.value)}
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">
              Skutočná nákupná cena (USD · spot {formatPriceUsd(draft.spotPriceUsd)})
            </span>
            <input
              type="number"
              step="any"
              min="0.000001"
              required
              value={priceUsd}
              onChange={(e) => setPriceUsd(e.target.value)}
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
            />
          </label>
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 flex items-center justify-between text-xs">
            <span className="text-zinc-300">Vypočítané kusy:</span>
            <span className="font-semibold text-emerald-300 data-value">
              {qty > 0 ? `${qty.toFixed(draft.symbol === 'BTC' ? 6 : 4)} ${draft.symbol}` : '—'}
            </span>
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Poznámka</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm focus:outline-none focus:border-emerald-400"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/5 text-sm text-zinc-300"
            >
              Zrušiť
            </button>
            <button
              type="submit"
              disabled={saving || qty <= 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-sm disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Zapisujem…' : `Potvrdiť ${formatUsd(usd, 0)}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
