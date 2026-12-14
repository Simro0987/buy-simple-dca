import { useQuery } from '@tanstack/react-query';
import { Lock, Unlock } from 'lucide-react';
import type { Advisor, usePhase1 } from '@/components/phase1/usePhase1';
import { useMacroFeed } from '@/hooks/usePhase9Data';
import { planTakeProfit, trezorRatio, type TpPosition } from '@/lib/phase9/trezor';
import { isAltCategory } from '@/lib/phase6/profitDrip';
import { planSweeps, type SweepBalance } from '@/lib/execution/sweep';
import { fetchHlSpotBalances, fetchHlSpotMarkets, fetchHlBook } from '@/lib/execution/hyperliquidSpot';
import { fetchLighterBalances, fetchLighterSpotMarkets } from '@/lib/execution/lighterSpot';
import { fmtUsd } from '@/lib/phase1/format';
import { useExecSettings } from './useExecSettings';

const RWA = new Set(['PROXY', 'VAULT_AMMO', 'VAULT_PERMANENT']);

/** Phase 9 — Take-Profit lock (WACB) & routing + "PRESUN NA COLD" sweep notices. */
export function Phase9TodayExtras({ advisor, p1 }: { advisor: Advisor; p1: ReturnType<typeof usePhase1> }) {
  const feed = useMacroFeed();
  const settings = useExecSettings();
  const sBtc = advisor.cycle.sBtc;
  const ratio = trezorRatio(feed);
  const drip = p1.profitDrip;

  const positions: TpPosition[] = advisor.portfolio.dcaHoldings
    .filter((h) => h.quantity > 0)
    .map((h) => {
      const sym = h.asset.symbol;
      const isBtc = sym === 'BTC';
      const src = drip.sources.find((x) => x.symbol === sym);
      // proposed TP: profit-drip amount when the drip is active for this alt; otherwise the surplus above WACB
      const surplus = h.avgCostUsd && h.avgCostUsd > 0 ? Math.max(0, h.valueUsd - h.avgCostUsd * h.quantity) : 0;
      return { symbol: sym, isBtc, isAlt: isAltCategory(h.asset.category) && !RWA.has(h.asset.category), quantity: h.quantity, priceUsd: h.priceUsd, wacbUsd: h.avgCostUsd, proposedUsd: src ? src.dripUsd : surplus };
    })
    .filter((p) => (p.isBtc || p.isAlt) && p.wacbUsd && p.priceUsd && p.priceUsd > p.wacbUsd && p.proposedUsd > 0);
  const tp = planTakeProfit(sBtc, positions, ratio);

  const hlAddr = settings.hyperliquidAddress;
  const ltIdx = settings.lighterAccountIndex;
  const sweep = useQuery({
    queryKey: ['phase9-sweep', hlAddr, ltIdx],
    enabled: /^0x[0-9a-fA-F]{40}$/.test(hlAddr) || /^\d+$/.test(ltIdx),
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const out: SweepBalance[] = [];
      if (/^0x[0-9a-fA-F]{40}$/.test(hlAddr)) {
        const [bals, markets] = await Promise.all([fetchHlSpotBalances(hlAddr), fetchHlSpotMarkets()]);
        for (const b of bals) {
          const m = markets.find((x) => x.base === b.coin);
          if (!m) continue;
          const book = await fetchHlBook(m.coin).catch(() => null);
          const mid = book?.bids[0] && book?.asks[0] ? (book.bids[0].px + book.asks[0].px) / 2 : null;
          out.push({ exchange: 'Hyperliquid', token: b.coin, qty: b.total, priceUsd: mid });
        }
      }
      if (/^\d+$/.test(ltIdx)) {
        const [bals, markets] = await Promise.all([fetchLighterBalances(ltIdx), fetchLighterSpotMarkets()]);
        for (const b of bals) {
          const m = markets.find((x) => x.base === b.symbol);
          if (m) out.push({ exchange: 'Lighter', token: b.symbol, qty: b.total, priceUsd: m.lastPrice });
        }
      }
      return planSweeps(out);
    },
  });

  return (
    <div className="space-y-2">
      <section data-testid="tp-lock" className="rounded-2xl border border-white/[0.08] bg-black/20 p-3 space-y-1.5">
        <p className="text-[10px] font-bold tracking-wider text-zinc-300 flex items-center gap-1.5">
          {tp.orders.length ? <Unlock className="w-3.5 h-3.5 text-emerald-300" /> : <Lock className="w-3.5 h-3.5 text-zinc-400" />} TAKE-PROFIT ZÁMOK (WACB)
        </p>
        {tp.orders.map((o) => (
          <p key={o.symbol} className="text-[11px] text-emerald-200 leading-snug break-words data-value">
            Predaj {o.symbol} za {fmtUsd(o.usd, 2)} (PnL +{o.pnlPct.toFixed(1)} % vs WACB) → {o.routeSk}
          </p>
        ))}
        {tp.blocked.length > 0 && (
          <div className="space-y-0.5">
            {tp.blocked.slice(0, 6).map((b) => (
              <p key={b.symbol} className="text-[10px] text-zinc-400 leading-snug break-words data-value">
                {b.symbol}: TAKE-PROFIT ZABLOKOVANÝ — {b.blocksSk.join(' · ')}
              </p>
            ))}
          </div>
        )}
        {tp.orders.length === 0 && tp.blocked.length === 0 && <p className="text-[10px] text-zinc-500">Žiadna pozícia so ziskom nad WACB na vyhodnotenie.</p>}
        <p className="text-[9px] text-zinc-600 leading-snug">Povolené len pri S_BTC &gt; 65, PnL vs WACB ≥ +15 % a sume ≥ $20. Altcoin zisky → WBTC (Arbitrum), BTC zisky → Trezor (sUSDS / zlato {ratio.susdsPct}/{ratio.goldPct}). Kvapkanie ziskov ostáva samostatné odporúčanie.</p>
      </section>
      {(sweep.data ?? []).map((n) => (
        <p key={`${n.exchange}-${n.token}`} data-testid="sweep-notice" className="rounded-xl border border-sky-400/30 bg-sky-400/[0.06] px-3 py-2 text-[11px] text-sky-100 leading-snug break-words">
          {n.textSk}
        </p>
      ))}
    </div>
  );
}
