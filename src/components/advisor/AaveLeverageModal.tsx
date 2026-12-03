import { useEffect, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { formatUsd } from '@/components/advisor/formatters';

export interface AaveLeverageModalDraft {
  mode: 'BOOST' | 'REPAY';
  suggestedUsdc: number;
  btcPriceUsd: number;
}

interface Props {
  draft: AaveLeverageModalDraft | null;
  onClose: () => void;
  onConfirmBoost: (params: { borrowUsdc: number; addedWbtc: number; note?: string }) => Promise<void>;
  onConfirmRepay: (params: {
    repayUsdc: number;
    fromExternalCash: boolean;
    collateralWbtcSold?: number;
    note?: string;
  }) => Promise<void>;
}

export function AaveLeverageModal({ draft, onClose, onConfirmBoost, onConfirmRepay }: Props) {
  const [usdcAmount, setUsdcAmount] = useState('');
  const [wbtcDelta, setWbtcDelta] = useState('');
  const [fromExternalCash, setFromExternalCash] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!draft) return;
    const amt = Math.max(0, draft.suggestedUsdc);
    setUsdcAmount(amt > 0 ? amt.toFixed(2) : '');
    const estWbtc = draft.btcPriceUsd > 0 && amt > 0 ? amt / draft.btcPriceUsd : 0;
    setWbtcDelta(estWbtc > 0 ? estWbtc.toFixed(6) : '');
    setFromExternalCash(false);
    setNote(
      draft.mode === 'BOOST'
        ? 'DeFi Saver Aave V3 Boost'
        : 'DeFi Saver Aave V3 Repay',
    );
  }, [draft]);

  if (!draft) return null;

  const parsedUsdc = Number(usdcAmount.replace(',', '.')) || 0;
  const parsedWbtc = Number(wbtcDelta.replace(',', '.')) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedUsdc <= 0) return;
    setSaving(true);
    try {
      if (draft.mode === 'BOOST') {
        await onConfirmBoost({
          borrowUsdc: parsedUsdc,
          addedWbtc: parsedWbtc > 0 ? parsedWbtc : draft.btcPriceUsd > 0 ? parsedUsdc / draft.btcPriceUsd : 0,
          note: note.trim(),
        });
      } else {
        await onConfirmRepay({
          repayUsdc: parsedUsdc,
          fromExternalCash,
          collateralWbtcSold: fromExternalCash ? 0 : parsedWbtc,
          note: note.trim(),
        });
      }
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
            {draft.mode === 'BOOST' ? 'Zapísať Aave V3 Boost' : 'Zapísať Aave V3 Repay'}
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

        <form onSubmit={handleSubmit} className="space-y-3.5 mt-4">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-400">
              {draft.mode === 'BOOST' ? 'Navýšenie dlhu (USDC)' : 'Splatená suma dlhu (USDC)'}
            </span>
            <input
              type="number"
              step="any"
              min="0.01"
              required
              value={usdcAmount}
              onChange={(e) => {
                setUsdcAmount(e.target.value);
                const val = Number(e.target.value.replace(',', '.')) || 0;
                if (draft.btcPriceUsd > 0 && val > 0) {
                  setWbtcDelta((val / draft.btcPriceUsd).toFixed(6));
                }
              }}
              className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
            />
          </label>

          {draft.mode === 'REPAY' && (
            <label className="flex items-start gap-2 rounded-xl bg-white/5 border border-white/10 p-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={fromExternalCash}
                onChange={(e) => setFromExternalCash(e.target.checked)}
                className="mt-0.5 rounded border-white/30"
              />
              <span className="text-[11px] text-zinc-300 leading-snug">
                Splatené z novej externej hotovosti (bez predaja WBTC kolaterálu — pripočíta sa do 100 % BTC Benchmarku)
              </span>
            </label>
          )}

          {(!fromExternalCash || draft.mode === 'BOOST') && (
            <label className="block space-y-1">
              <span className="text-xs text-zinc-400">
                {draft.mode === 'BOOST' ? 'Pridaný WBTC kolaterál (ks)' : 'Predaný WBTC z kolaterálu (ks)'}
              </span>
              <input
                type="number"
                step="any"
                min="0"
                value={wbtcDelta}
                onChange={(e) => setWbtcDelta(e.target.value)}
                className="w-full rounded-xl bg-white/5 border border-white/15 px-3 py-2 text-sm data-value focus:outline-none focus:border-emerald-400"
              />
            </label>
          )}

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
              disabled={saving || parsedUsdc <= 0}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold text-sm disabled:opacity-50 ${
                draft.mode === 'BOOST'
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-black'
                  : 'bg-amber-400 hover:bg-amber-300 text-black'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              {saving ? 'Zapisujem…' : `Potvrdiť ${formatUsd(parsedUsdc, 0)}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
