import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getAdapter } from '@/lib/execution/registry';
import { MAX_PRICE_IMPACT_PCT } from '@/lib/execution/guards';
import type { ExecToken } from '@/lib/execution/tokens';
import type { OrderKind, SpotOrderResult, SpotQuote } from '@/lib/execution/types';
import type { ExecSettings } from '@/lib/execution/settings';

export interface ApiOrderDraft {
  providerId: string;
  token: ExecToken;
  orderSymbol: string;
  kind: OrderKind;
  amountUsd: number;
  limitPriceUsd: number | null;
}

export interface JournalTrade {
  orderSymbol: string;
  qty: number;
  priceUsd: number;
  totalUsd: number;
  note: string;
}

export function ApiConfirmModal({ draft, settings, onClose, onJournal }: { draft: ApiOrderDraft | null; settings: ExecSettings; onClose: () => void; onJournal?: (t: JournalTrade) => Promise<void> | void }) {
  const [quote, setQuote] = useState<SpotQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SpotOrderResult | null>(null);
  const provider = draft ? getAdapter(draft.providerId) : null;

  useEffect(() => {
    setQuote(null);
    setResult(null);
    if (!draft || !provider) return;
    let alive = true;
    setLoading(true);
    provider
      .getSpotQuote({ token: draft.token, amountUsd: draft.amountUsd })
      .then((q) => alive && setQuote(q))
      .catch(() => alive && setQuote(null))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [draft, provider]);

  if (!draft || !provider) return null;
  const impact = draft.kind === 'MARKET' ? (quote?.priceImpactPct ?? null) : 0;
  const impactBlocked = impact !== null && impact > MAX_PRICE_IMPACT_PCT;
  const capBlocked = draft.amountUsd > settings.maxOrderUsd;
  const noQuote = draft.kind === 'MARKET' && !loading && impact === null;
  const blocked = impactBlocked || capBlocked || noQuote || busy;

  const confirm = async () => {
    if (!provider.executeSpotOrder) return;
    setBusy(true);
    try {
      const r = await provider.executeSpotOrder({ token: draft.token, kind: draft.kind, amountUsd: draft.amountUsd, limitPriceUsd: draft.limitPriceUsd, confirmed: true }, { dryRun: settings.dryRun, maxOrderUsd: settings.maxOrderUsd });
      setResult(r);
      // journal only after a REAL (non dry-run) filled market order
      if (r.ok && !r.dryRun && r.priceUsd && r.filledQty && onJournal) {
        await onJournal({
          orderSymbol: draft.orderSymbol,
          qty: r.filledQty,
          priceUsd: r.priceUsd,
          totalUsd: draft.amountUsd,
          note: `${provider.name} SPOT ${draft.kind === 'MARKET' ? 'Market' : '7D Limit'} · orderId ${r.orderId ?? '—'} · ${r.pair}`,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const row = (k: string, v: string) => (
    <div className="flex items-start justify-between gap-2 text-[11px]">
      <span className="text-zinc-400 shrink-0">{k}</span>
      <span className="text-zinc-100 data-value text-right break-words min-w-0">{v}</span>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-testid="api-confirm-modal" className="max-w-[360px] w-[calc(100vw-24px)] p-4 space-y-2">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2 flex-wrap">
            ⚡ Potvrdenie SPOT príkazu
            {settings.dryRun && (
              <span data-testid="dry-run-badge" className="text-[10px] px-1.5 py-0.5 rounded border border-amber-400/50 bg-amber-400/15 text-amber-200">
                DRY-RUN
              </span>
            )}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-1">
          {row('Burza', provider.name)}
          {row('Spot pár', quote?.pair ?? '—')}
          {row('Typ', draft.kind === 'MARKET' ? 'SPOT Market' : 'SPOT 7D Limit')}
          {row('Suma', `$${draft.amountUsd.toFixed(2)} USDC`)}
          {row('Limitná cena', draft.kind === 'LIMIT_7D' && draft.limitPriceUsd ? `$${draft.limitPriceUsd}` : '—')}
          {row('Odhad. cena', loading ? 'načítavam…' : quote?.priceUsd ? `$${quote.priceUsd.toPrecision(6)}` : '—')}
          {row('Price impact / slippage', loading ? 'načítavam…' : impact === null ? 'neznámy' : `${impact.toFixed(3)} % (max 1 %)`)}
          {row('Max. limit na príkaz', `$${settings.maxOrderUsd.toFixed(2)}`)}
        </div>
        {impactBlocked && <p className="text-[11px] text-rose-300">Hard stop: price impact nad 1 %.</p>}
        {capBlocked && <p className="text-[11px] text-rose-300">Suma presahuje max. limit na 1 API príkaz.</p>}
        {noQuote && <p className="text-[11px] text-rose-300">Kotácia nedostupná — príkaz zablokovaný.</p>}
        {result && <p className={`text-[11px] break-words ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{result.ok ? result.statusSk : result.errorSk}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-white/10 px-2 py-1.5 text-[11px] text-zinc-300">
            Zavrieť
          </button>
          {!result?.ok && (
            <button type="button" data-testid="api-confirm-btn" disabled={blocked} onClick={confirm} className="flex-1 rounded-lg bg-emerald-500 px-2 py-1.5 text-[11px] font-semibold text-[#05080A] disabled:opacity-40">
              {busy ? 'Odosielam…' : settings.dryRun ? 'Simulovať (Dry-Run)' : 'Potvrdiť SPOT nákup'}
            </button>
          )}
        </div>
        <p className="text-[9px] text-zinc-500 leading-snug">Len SPOT, len Trade-Only kľúč bez práva výberu. Aplikácia nikdy nevyberá prostriedky.</p>
      </DialogContent>
    </Dialog>
  );
}
