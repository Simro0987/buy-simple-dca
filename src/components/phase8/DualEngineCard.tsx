import { Cpu, Landmark, Vault } from 'lucide-react';
import { CopyPill } from '@/components/advisor/TerminalPrimitives';
import { fmtUsd } from '@/lib/phase1/format';
import type { Advisor } from '@/components/phase1/usePhase1';
import type { usePhase8 } from './usePhase8';

const CRYPTO_VENUE: Record<string, [string, string]> = {
  ARBITRUM: ['Arbitrum', 'CoW Swap / 1inch'],
  SOLANA: ['Solana', 'Jupiter'],
  HYPEREVM: ['HyperEVM', 'Hyperliquid Spot'],
  NEAR: ['NEAR', 'Ref Finance'],
};

/** Phase 8 — "ČO ROBIŤ DNES" dual engine: Krypto vs RWA split + concrete buy lines. */
export function DualEngineCard({ advisor, p8 }: { advisor: Advisor; p8: ReturnType<typeof usePhase8> }) {
  const e = p8.engine;
  const s = e.split;
  const seg = [
    { k: 'Krypto', v: s.crypto, c: '#34d399' },
    { k: 'RWA', v: s.rwaStocks, c: '#38bdf8' },
    { k: 'RWA→BTC', v: s.rwaToBtc, c: '#f59e0b' },
    { k: 'Trezor', v: s.trezor + (e.budget > 0 ? e.redirectUsd / e.budget : 0), c: '#a78bfa' },
  ].filter((x) => x.v > 0.0005);
  // crypto engine lines: this week's crypto orders scaled to the crypto share; RWA→BTC lands on Core BTC
  const orders = advisor.execution.orders.filter((o) => o.totalUsd > 0);
  const oSum = orders.reduce((a, o) => a + o.totalUsd, 0);
  const scale = oSum > 0 ? e.cryptoUsd / oSum : 0;
  const crypto = orders
    .map((o) => ({ sym: o.asset.symbol, usd: o.totalUsd * scale + (o.asset.symbol === 'BTC' ? e.rwaToBtcUsd : 0), net: o.asset.network }))
    .filter((o) => o.usd >= 1)
    .sort((a, b) => b.usd - a.usd);
  if (e.rwaToBtcUsd >= 1 && !crypto.some((c) => c.sym === 'BTC')) crypto.unshift({ sym: 'BTC', usd: e.rwaToBtcUsd, net: 'ARBITRUM' });
  return (
    <div data-testid="dual-engine" className="rounded-xl border border-white/[0.08] bg-black/20 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-bold tracking-wider text-zinc-300">DUAL-ENGINE DCA · {fmtUsd(e.budget, 2)}</p>
        <p data-testid="dual-split" className="text-[10px] text-zinc-300 data-value whitespace-nowrap">
          {(s.crypto * 100).toFixed(0)} / {((1 - s.crypto) * 100).toFixed(0)}
        </p>
      </div>
      <div className="h-2 rounded-full bg-[#111620] overflow-hidden flex">
        {seg.map((x) => (
          <div key={x.k} style={{ width: `${x.v * 100}%`, background: x.c }} className="h-full" title={`${x.k} ${(x.v * 100).toFixed(1)} %`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-zinc-400 data-value">
        {seg.map((x) => (
          <span key={x.k} className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: x.c }} />
            {x.k} {(x.v * 100).toFixed(1)} %
          </span>
        ))}
      </div>
      {s.reasonsSk.map((r) => (
        <p key={r} className="text-[10px] text-zinc-300 leading-snug break-words">• {r}</p>
      ))}

      <div data-testid="engine-crypto" className="space-y-1">
        <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5">
          <Cpu className="w-3.5 h-3.5" /> Krypto engine · {fmtUsd(e.cryptoUsd + e.rwaToBtcUsd, 2)}
        </p>
        <p className="text-[10px] text-zinc-500 leading-snug break-words data-value">{e.cryptoSignalsSk}</p>
        {crypto.slice(0, 5).map((c) => {
          const [chain, dex] = CRYPTO_VENUE[c.net] ?? [c.net, '—'];
          return (
            <div key={c.sym} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-zinc-100 data-value min-w-0 break-words">
                {c.sym} {fmtUsd(c.usd, 2)} · {chain} · {dex}
              </span>
              <CopyPill valueToCopy={c.usd.toFixed(2)} label="Kopírovať USD" className="shrink-0" />
            </div>
          );
        })}
      </div>

      <div data-testid="engine-rwa" className="space-y-1">
        <p className="text-[11px] font-semibold text-sky-300 flex items-center gap-1.5">
          <Landmark className="w-3.5 h-3.5" /> RWA engine · {fmtUsd(e.rwaUsd, 2)}
        </p>
        <p className="text-[10px] text-zinc-500 leading-snug break-words data-value">{e.rwaSignalsSk}</p>
        {e.lines.length === 0 && e.rwaUsd > 0 && (
          <p className="text-[10px] text-zinc-400">Žiadny likvidný podhodnotený RWA token — suma ide do Trezoru.</p>
        )}
        {e.lines.map((l) => (
          <div key={l.symbol} data-testid="rwa-buy-line" className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2 py-1.5 space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-white data-value min-w-0 break-words">
                {l.symbol}
                {l.core ? ' (Core Akcie)' : ''} {fmtUsd(l.usd, 2)} · {l.chainSk} · {l.venueSk}
              </span>
              <CopyPill valueToCopy={l.usd.toFixed(2)} label="Kopírovať USD" className="shrink-0" />
            </div>
            <p className="text-[10px] text-zinc-300 leading-snug break-words data-value">{l.reasonSk}</p>
            <p className={`text-[10px] leading-snug break-words ${l.nyseSk.startsWith('NYSE otvorená') ? 'text-emerald-300' : 'text-amber-300'}`}>{l.nyseSk}</p>
            <p className="text-[10px] text-zinc-500 leading-snug break-words">{l.badgesSk}</p>
            {l.capNoteSk && <p className="text-[10px] text-amber-300 leading-snug break-words">{l.capNoteSk}</p>}
          </div>
        ))}
      </div>

      {e.trezorUsd >= 0.01 && (
        <p data-testid="engine-trezor" className="text-[11px] text-violet-200 flex items-center gap-1.5 data-value">
          <Vault className="w-3.5 h-3.5 shrink-0" /> 80/20 Trezor (sUSDS + zlato): {fmtUsd(e.trezorUsd, 2)}
        </p>
      )}
      <p className="text-[9px] text-zinc-600 leading-snug break-words">
        Dáta: VIX / S&P {e.macroAsOf ?? '—'} · RWA univerzum {e.universeCount} tokenov (xStocks, likvidita DexScreener, RugCheck) · len spot, bez perpov.
      </p>
    </div>
  );
}
