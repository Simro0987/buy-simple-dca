import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { AdvisorSymbol } from '@/lib/advisorAssets';

interface Props {
  symbol: AdvisorSymbol | null;
  onClose: () => void;
  onConfirm: (params: { symbol: AdvisorSymbol; quantity: number; note?: string }) => Promise<void>;
}

export function StakingYieldModal({ symbol, onClose, onConfirm }: Props) {
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!symbol) return;
    setQuantity('');
    setNote(`Staking výnos (${symbol})`);
  }, [symbol]);

  if (!symbol) return null;

  const qty = Number(quantity.replace(',', '.')) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qty <= 0) return;
    setSaving(true);
    try {
      await onConfirm({ symbol, quantity: qty, note: note.trim() });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-[#0F131A]/95 backdrop-blur-xl border border-white/[0.08] rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 text-white shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <h3 className="text-base font-semibold">Zapísať Staking výnos · {symbol}</h3>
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
          <p className="text-[11px] text-zinc-400">
            Pasívny staking výnos navýši tvoje reálne kusy a zlepší Alfu voči BTC bez nafúknutia 100 % BTC Benchmarku.
          </p>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Pripísané kusy ({symbol})</span>
            <input
              type="number"
              step="any"
              min="0.000001"
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="0.0000"
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
            />
          </label>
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
              <Sparkles className="w-4 h-4" />
              {saving ? 'Ukladám…' : 'Zapísať výnos'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
