import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, ShieldCheck, TriangleAlert } from 'lucide-react';
import { gasGuard, nativeGasNote, rankRoutes, type NetworkId } from '@/engines/curatorEngine';
import { fetchQuotes, fetchRefPrices, fetchTokenDecimals, NATIVE_PRICE_KEY, priceKeyFor } from '@/engines/curatorQuotes';
import { getNetwork } from '@/engines/curatorEngine';
import { fmtPct, fmtUsd } from '@/lib/phase1/format';

export interface RouteTarget {
  network: NetworkId;
  /** token bought (BUY) — or USDC when selling */
  outAddress: string;
  /** omitted → read from chain / Jupiter */
  outDecimals?: number;
  hlSymbol?: string;
  /** SELL leg: token sold */
  sell?: { address: string; decimals?: number; units: number; symbol: string };
}

/** 3–5 best WORKING non-KYC routes (live public quotes). Lazy: quotes load only when opened. */
export function RoutesPanel({ target, inUsd, usedNetworks, labelSk = 'Non-KYC trasy' }: { target: RouteTarget; inUsd: number; usedNetworks: ReadonlySet<NetworkId>; labelSk?: string }) {
  const [open, setOpen] = useState(false);
  const net = getNetwork(target.network);
  const q = useQuery({
    queryKey: ['phase2-routes', target.network, target.outAddress, target.sell?.address ?? '', Math.round(inUsd)],
    enabled: open && inUsd > 0,
    staleTime: 60_000,
    retry: 0,
    queryFn: async () => {
      const px = await fetchRefPrices([{ network: target.network, address: target.outAddress, hlSymbol: target.hlSymbol }]);
      const outKey = priceKeyFor(target.network, target.outAddress, target.hlSymbol);
      const outPrice = outKey ? px[outKey] : undefined;
      const native = net ? px[NATIVE_PRICE_KEY[net.nativeGasSymbol] ?? ''] ?? null : null;
      const dec = target.outDecimals ?? (await fetchTokenDecimals(target.network, target.outAddress));
      const sellDec = target.sell ? (target.sell.decimals ?? (await fetchTokenDecimals(target.network, target.sell.address))) : null;
      if (!outPrice || dec === null || (target.sell && sellDec === null)) return { routes: [], noPrice: true };
      const quotes = await fetchQuotes({
        network: target.network,
        outAddress: target.outAddress,
        outDecimals: dec,
        inUsd,
        outPriceUsd: outPrice,
        nativePriceUsd: native,
        hlSymbol: target.hlSymbol,
        inToken: sellDec !== null && target.sell ? { address: target.sell.address, decimals: sellDec, units: target.sell.units } : undefined,
      });
      return { routes: rankRoutes(quotes), noPrice: false };
    },
  });
  const routes = q.data?.routes ?? [];
  const guard = q.data ? gasGuard(routes, inUsd) : null;
  const gasNote = nativeGasNote(target.network, usedNetworks);

  return (
    <div className="rounded-xl bg-white/[0.02] border border-white/[0.06]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] text-zinc-300">
        <span className="truncate">
          {labelSk} · {net?.labelSk ?? target.network}
        </span>
        {open ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
      </button>
      {open && (
        <div className="px-2.5 pb-2.5 space-y-1.5">
          {gasNote && (
            <p data-testid="gas-note" className="text-[10px] leading-snug rounded-lg px-2 py-1 bg-yellow-400/10 border border-yellow-400/30 text-yellow-200 flex gap-1.5">
              <TriangleAlert className="w-3 h-3 shrink-0 mt-0.5" /> {gasNote}
            </p>
          )}
          {q.isFetching && <p className="text-[10px] text-zinc-500">Načítavam živé kotácie…</p>}
          {!q.isFetching && q.data?.noPrice && <p className="text-[10px] text-zinc-500">Chýba živá referenčná cena alebo desatinné miesta tokenu — trasy sa nezobrazia.</p>}
          {!q.isFetching && guard && !guard.ok && (
            <p data-testid="gas-guard" className="text-[10px] rounded-lg px-2 py-1 bg-rose-500/10 border border-rose-500/30 text-rose-200">
              {guard.noteSk}
            </p>
          )}
          {guard?.ok &&
            routes.map((r, i) => (
              <div key={r.venue} className="rounded-lg bg-[#111620] border border-white/[0.06] px-2 py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-white font-medium truncate">
                    {i + 1}. {r.nameSk}
                  </p>
                  <p className="text-[11px] text-emerald-300 data-value shrink-0">{fmtUsd(r.netOutUsd, 2)} netto</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {r.mevProtected && <span className="text-[9px] px-1 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/25">MEV</span>}
                  <span className="text-[9px] px-1 rounded bg-sky-400/10 text-sky-300 border border-sky-400/25 inline-flex items-center gap-0.5">
                    <ShieldCheck className="w-2.5 h-2.5" /> Verified: {r.verifiedDomain}
                  </span>
                  <span className="text-[9px] px-1 rounded bg-white/[0.04] text-zinc-300 border border-white/10">
                    Fee + Gas {fmtUsd(r.feeGasUsd, 2)}
                    {r.feeEstimated ? ' (odhad)' : ''}
                  </span>
                  <span className="text-[9px] px-1 rounded bg-white/[0.04] text-zinc-300 border border-white/10">impact {r.impactPct === null ? '—' : fmtPct(r.impactPct, 2)}</span>
                </div>
              </div>
            ))}
          {!q.isFetching && q.data && !q.data.noPrice && routes.length === 0 && <p className="text-[10px] text-zinc-500">Žiadna funkčná trasa — skús neskôr.</p>}
          <p className="text-[9px] text-zinc-600">Iba odporúčanie · nič sa nepodpisuje ani neodosiela · domény over pred pripojením peňaženky.</p>
        </div>
      )}
    </div>
  );
}
