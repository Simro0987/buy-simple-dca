import { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';
import type { AdvisorTransaction } from '@/lib/advisorAssets';

interface Props {
  transaction: AdvisorTransaction | null;
  onClose: () => void;
  onSave: (
    txId: string,
    patch: { created_at: string; quantity: number; price_usd: number; total_usd: number; note: string | null },
  ) => Promise<void>;
}

export function EditTransactionModal({ transaction, onClose, onSave }: Props) {
  const [dateStr, setDateStr] = useState('');
  const [quantity, setQuantity] = useState('');
  const [priceUsd, setPriceUsd] = useState('');
  const [totalUsd, setTotalUsd] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!transaction) return;
    setDateStr(transaction.created_at.slice(0, 16));
    setQuantity(String(transaction.quantity));
    setPriceUsd(String(transaction.price_usd));
    setTotalUsd(String(transaction.total_usd));
    setNote(transaction.note ?? '');
  }, [transaction]);

  if (!transaction) return null;

  const q = Number(quantity.replace(',', '.')) || 0;
  const px = Number(priceUsd.replace(',', '.')) || 0;
  const tot = Number(totalUsd.replace(',', '.')) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (q < 0 || px < 0 || tot < 0) return;
    setSaving(true);
    try {
      const iso = dateStr ? new Date(dateStr).toISOString() : transaction.created_at;
      await onSave(transaction.id, {
        created_at: Number.isNaN(new Date(iso).getTime()) ? transaction.created_at : iso,
        quantity: q,
        price_usd: px,
        total_usd: tot,
        note: note.trim() || null,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-md bg-[#0F131A]/95 backdrop-blur-xl border border-white/[0.08] rounded-t-2xl sm:rounded-2xl p-4 sm:p-5 text-white shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <h3 className="text-base font-semibold">
            Upraviť transakciu · {transaction.asset_symbol}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť"
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 mt-4">
          <p className="text-[11px] text-zinc-400">
            Po uložení sa automaticky prepočíta cena v BTC aj tieňové BTC pre benchmark podľa pôvodného kurzu BTC.
          </p>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Dátum a čas</span>
            <input
              type="datetime-local"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
            />
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Kusy</span>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={quantity}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  const nq = Number(e.target.value.replace(',', '.')) || 0;
                  if (nq > 0 && px > 0) setTotalUsd((nq * px).toFixed(2));
                }}
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">Cena (USD)</span>
              <input
                type="number"
                step="any"
                min="0"
                required
                value={priceUsd}
                onChange={(e) => {
                  setPriceUsd(e.target.value);
                  const np = Number(e.target.value.replace(',', '.')) || 0;
                  if (q > 0 && np > 0) setTotalUsd((q * np).toFixed(2));
                }}
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">Celková suma (USD)</span>
            <input
              type="number"
              step="any"
              min="0"
              required
              value={totalUsd}
              onChange={(e) => setTotalUsd(e.target.value)}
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
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-sm disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Ukladám…' : 'Uložiť zmeny'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
