import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AdvisorSymbol } from '@/lib/advisorAssets';
import { dynamicCapPct } from '@/lib/phase1/curves';
import {
  autoSyncNewPositions,
  finalizeRemovals,
  planPromotions,
  reconcileWatchlist,
  suggestRemovals,
  suggestHeldAltcoinRemovals,
  valueCandidate,
  MIN_SCORE,
  SLOT_HARD_CAP,
  type DynamicPosition,
  type Evaluated,
  type PositionHealth,
  type RemovalConfirmation,
  type WatchItem,
} from '@/engines/discoveryEngine';
import { fetchVsBtc90d, type RelPerf } from '@/engines/btcRelative';
import { fetchCryptoCandidates, fetchSecurity, fetchTradFiCandidates, resolveCryptoContract } from '@/engines/discoverySources';
import type { NetworkId } from '@/engines/curatorEngine';
import type { Advisor, usePhase1 } from '@/components/phase1/usePhase1';

const LS = {
  watch: 'phase2_watchlist',
  positions: 'phase2_positions',
  confirmations: 'phase2_removal_confirmations',
  realized: 'phase2_realized_removed',
  evaluated: 'phase2_discovery_last_known',
} as const;

function read<T>(k: string, fb: T): T {
  try {
    const raw = localStorage.getItem(k);
    return raw ? (JSON.parse(raw) as T) : fb;
  } catch {
    return fb;
  }
}
function write(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // ignore quota
  }
}

const NET_MAP: Record<string, NetworkId> = { ARBITRUM: 'ARBITRUM', SOLANA: 'SOLANA', HYPEREVM: 'HYPERLIQUID', ETHEREUM: 'ETHEREUM' };
const MAX_SECURITY_CHECKS = 14;

/** Base advisor altcoins → Binance base asset + CoinGecko id (identifiers for the 90D TOKEN/BTC lookup). */
const CORE_ALT_IDS: Record<string, { binance: string | null; gecko: string }> = {
  wstETH: { binance: 'ETH', gecko: 'wrapped-steth' },
  SOL: { binance: 'SOL', gecko: 'solana' },
  AAVE: { binance: 'AAVE', gecko: 'aave' },
  LINK: { binance: 'LINK', gecko: 'chainlink' },
  HYPE: { binance: null, gecko: 'hyperliquid' },
  PENDLE: { binance: 'PENDLE', gecko: 'pendle' },
  RENDER: { binance: 'RENDER', gecko: 'render-token' },
  UNI: { binance: 'UNI', gecko: 'uniswap' },
  NEAR: { binance: 'NEAR', gecko: 'near' },
};

export interface RealizedRemoval {
  symbol: string;
  pnlUsd: number;
  at: string;
}

/** Discovery scan: live public APIs → valuation → mandatory security for the shortlist + already tracked symbols. */
async function runDiscovery(used: ReadonlySet<NetworkId>, trackedSymbols: ReadonlySet<string>): Promise<Evaluated[]> {
  const [crypto, tradfi] = await Promise.all([fetchCryptoCandidates().catch(() => []), fetchTradFiCandidates().catch(() => [])]);
  const valued = [...crypto, ...tradfi].map((c) => ({ c, v: valueCandidate(c) }));
  const tracked = valued.filter((x) => trackedSymbols.has(x.c.symbol.toUpperCase()));
  const best = valued.filter((x) => x.v.score >= MIN_SCORE && !tracked.includes(x)).sort((a, b) => b.v.score - a.v.score);
  const short = [...tracked, ...best].slice(0, MAX_SECURITY_CHECKS + tracked.length);
  const out: Evaluated[] = [];
  for (const x of short) {
    const c = x.c.assetClass === 'CRYPTO' ? await resolveCryptoContract(x.c, used) : x.c;
    out.push({ c, v: x.v, sec: await fetchSecurity(c) });
  }
  return out;
}

export function usePhase2(a: Advisor, p1: ReturnType<typeof usePhase1>) {
  const [watch, setWatch] = useState<WatchItem[]>(() => read(LS.watch, []));
  const [positions, setPositions] = useState<DynamicPosition[]>(() => read(LS.positions, []));
  const [confirmations, setConfirmations] = useState<RemovalConfirmation[]>(() => read(LS.confirmations, []));
  const [realized, setRealized] = useState<RealizedRemoval[]>(() => read(LS.realized, []));
  const [lastRemoved, setLastRemoved] = useState<Array<{ symbol: string; reasonSk: string }>>([]);

  const usedNetworks = useMemo(() => {
    const s = new Set<NetworkId>();
    for (const h of a.portfolio.dcaHoldings) if (h.valueUsd >= 1 && NET_MAP[h.asset.network]) s.add(NET_MAP[h.asset.network]);
    for (const t of a.discoveredWalletTokens) if (t.valueUsd >= 1 && NET_MAP[t.network]) s.add(NET_MAP[t.network]);
    for (const p of positions) s.add(p.network);
    if (s.size === 0) ['ARBITRUM', 'SOLANA'].forEach((n) => s.add(n as NetworkId)); // the app's default DCA networks
    return s;
  }, [a.portfolio.dcaHoldings, a.discoveredWalletTokens, positions]);

  const trackedSymbols = useMemo(() => new Set([...watch, ...positions].map((w) => w.symbol.toUpperCase())), [watch, positions]);
  const q = useQuery({
    queryKey: ['phase2-discovery'],
    staleTime: 6 * 60 * 60 * 1000,
    gcTime: 12 * 60 * 60 * 1000,
    retry: 0,
    refetchOnWindowFocus: false,
    queryFn: () => runDiscovery(usedNetworks, trackedSymbols),
    // last-known scan (≤ 6 h) is reused across reloads — heavy public datasets are not re-downloaded
    initialData: () => {
      const c = read<{ at: number; data: Evaluated[] } | null>(LS.evaluated, null);
      return c && Array.isArray(c.data) && c.data.length > 0 ? c.data : undefined;
    },
    initialDataUpdatedAt: () => read<{ at: number } | null>(LS.evaluated, null)?.at,
  });
  const evaluated: Evaluated[] = useMemo(() => q.data ?? [], [q.data]);
  useEffect(() => {
    if (q.data && q.data.length > 0 && q.dataUpdatedAt) {
      const c = read<{ at: number } | null>(LS.evaluated, null);
      if (!c || c.at !== q.dataUpdatedAt) write(LS.evaluated, { at: q.dataUpdatedAt, data: q.data });
    }
  }, [q.data, q.dataUpdatedAt]);

  const heldIds = useMemo(() => new Set(positions.map((p) => p.id)), [positions]);

  // 1) Watchlist auto add / auto remove (only on a fresh scan)
  useEffect(() => {
    if (!q.data || q.data.length === 0) return;
    setWatch((prev) => {
      const d = reconcileWatchlist(prev, q.data, heldIds, new Date().toISOString());
      write(LS.watch, d.next);
      if (d.removed.length) setLastRemoved(d.removed.map((r) => ({ symbol: r.symbol, reasonSk: r.reasonSk })));
      return d.next;
    });
  }, [q.data, heldIds]);

  const capFor = useCallback((w: WatchItem) => dynamicCapPct(w.baseCapPct, a.cycle.sBtc) ?? w.baseCapPct, [a.cycle.sBtc]);

  // 2) Multi-chain Auto-Sync: detected watchlist token → portfolio (WACB at detection) + journal
  const syncedRef = useRef<string>('');
  useEffect(() => {
    const sig = a.discoveredWalletTokens.map((t) => `${t.key}:${t.quantity}`).join('|') + '#' + watch.map((w) => w.id).join(',');
    if (sig === syncedRef.current) return;
    syncedRef.current = sig;
    const fresh = autoSyncNewPositions(watch, a.discoveredWalletTokens, capFor, new Date().toISOString());
    // refresh quantity / price of existing dynamic positions from the wallet
    const refreshed = positions.map((p) => {
      const t = a.discoveredWalletTokens.find((x) => (p.address ? x.mintOrAddress.toLowerCase() === p.address.toLowerCase() : x.symbol === p.symbol));
      return t ? { ...p, quantity: t.quantity, lastPriceUsd: t.priceUsd > 0 ? t.priceUsd : p.lastPriceUsd } : p;
    });
    if (fresh.length === 0 && refreshed.every((p, i) => p === positions[i])) return;
    const next = [...refreshed, ...fresh.filter((f) => !refreshed.some((p) => p.id === f.id))];
    setPositions(next);
    write(LS.positions, next);
    if (fresh.length) {
      const ids = new Set(fresh.map((f) => f.id));
      setWatch((prev) => {
        const w = prev.filter((x) => !ids.has(x.id));
        write(LS.watch, w);
        return w;
      });
      for (const f of fresh) {
        void a.appendJournalEvent({
          tx_type: 'POSITION_ADDED',
          asset_symbol: f.symbol as AdvisorSymbol,
          total_usd: f.quantity * f.wacbUsd,
          note: `Auto-Sync: ${f.symbol} (${f.roleSk}) presunutý z Watchlistu · strop ${f.capPct} % · WACB $${f.wacbUsd}`,
        });
      }
      toast.success(`Auto-Sync: ${fresh.map((f) => f.symbol).join(', ')} pridané do Portfólia`);
    }
  }, [a.discoveredWalletTokens, watch, positions, capFor, a]);

  // 3) Removal finalization: confirmed AND wallet balance < $1 → remove + realized PnL + journal
  useEffect(() => {
    if (confirmations.length === 0 || a.discoveredWalletTokens.length === 0) return;
    const valueOf = (p: DynamicPosition) => {
      const t = a.discoveredWalletTokens.find((x) => (p.address ? x.mintOrAddress.toLowerCase() === p.address.toLowerCase() : x.symbol === p.symbol));
      return t ? t.valueUsd : 0; // wallet synced and token gone → 0
    };
    const f = finalizeRemovals(positions, confirmations, valueOf);
    if (f.removed.length === 0) return;
    const ids = new Set(f.removed.map((r) => r.position.id));
    setPositions(f.remaining);
    write(LS.positions, f.remaining);
    const conf = confirmations.filter((c) => !ids.has(c.id));
    setConfirmations(conf);
    write(LS.confirmations, conf);
    const add = f.removed.map((r) => ({ symbol: r.position.symbol, pnlUsd: r.realizedPnlUsd, at: new Date().toISOString() }));
    const nextRealized = [...realized, ...add];
    setRealized(nextRealized);
    write(LS.realized, nextRealized);
    for (const r of f.removed) {
      void a.appendJournalEvent({
        tx_type: 'POSITION_REMOVED',
        asset_symbol: r.position.symbol as AdvisorSymbol,
        total_usd: Math.abs(r.realizedPnlUsd),
        note: `Odobraté (zostatok < $1) · realizovaný ${r.realizedPnlUsd >= 0 ? 'zisk' : 'strata'} ${r.realizedPnlUsd >= 0 ? '+' : '−'}$${Math.abs(r.realizedPnlUsd).toFixed(2)}`,
      });
    }
  }, [a.discoveredWalletTokens, confirmations, positions, realized, a]);

  // Promotions
  const weeklyInput = a.execution.weeklyInputUsd;
  const promotions = useMemo(() => {
    const activePositions = a.portfolio.dcaHoldings.filter((h) => h.valueUsd >= 1).length + positions.length;
    const trimSources = a.portfolio.dcaHoldings
      .filter((h) => h.asset.category !== 'CORE' && h.valueUsd > 0)
      .map((h) => {
        const cap = a.scoring.capsPct?.[h.asset.symbol] ?? h.asset.portfolioCapPct ?? null;
        const over = cap !== null ? Math.max(0, ((h.shareOfDcaPct - cap) / 100) * a.portfolio.totalDcaUsd) : 0;
        return { symbol: h.asset.symbol, category: h.asset.category, heat: h.shareOfDcaPct - (cap ?? h.shareOfDcaPct), pnlPct: h.pnlUsdPct, trimmableUsd: over };
      });
    return planPromotions(watch, {
      macroGateOpen: p1.gate.open,
      activePositions,
      weeklyFreeUsd: a.execution.savedToReserveUsd,
      susdsAmmoUsd: a.vault.bearAmmoUsd,
      trimSources,
      ticketUsd: Math.max(25, Math.round(weeklyInput * 0.1)),
    });
  }, [watch, positions.length, a.portfolio, a.scoring.capsPct, a.execution.savedToReserveUsd, a.vault.bearAmmoUsd, p1.gate.open, weeklyInput]);

  // Removal suggestions
  // 90D TOKEN/BTC for held altcoins (base advisor SATELLITE/HIGH_BETA + Auto-Sync positions)
  const heldAlts = useMemo(
    () => a.portfolio.dcaHoldings.filter((h) => (h.asset.category === 'SATELLITE' || h.asset.category === 'HIGH_BETA') && h.valueUsd >= 1),
    [a.portfolio.dcaHoldings],
  );
  const relKey = [...heldAlts.map((h) => h.asset.symbol), ...positions.map((p) => p.symbol)].join(',');
  const rel = useQuery({
    queryKey: ['phase3-vs-btc-90d', relKey],
    enabled: relKey.length > 0,
    staleTime: 6 * 60 * 60 * 1000,
    retry: 0,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const out: Record<string, RelPerf> = {};
      const jobs: Array<[string, string | null, string | null]> = [
        ...heldAlts.map((h) => [h.asset.symbol, CORE_ALT_IDS[h.asset.symbol]?.binance ?? null, CORE_ALT_IDS[h.asset.symbol]?.gecko ?? null] as [string, string | null, string | null]),
        ...positions.map((p) => [p.symbol, p.symbol.toUpperCase(), p.geckoId ?? null] as [string, string | null, string | null]),
      ];
      for (const [sym, bin, gecko] of jobs) {
        const r = await fetchVsBtc90d(sym, bin, gecko);
        if (r) out[sym] = r;
      }
      return out;
    },
  });
  const vsBtc = useMemo<Record<string, RelPerf>>(() => rel.data ?? {}, [rel.data]);

  const removalSuggestions = useMemo(() => {
    const health = new Map<string, PositionHealth>();
    for (const p of positions) {
      const e = evaluated.find((x) => x.c.id === p.id || (p.address && x.c.address?.toLowerCase() === p.address.toLowerCase()) || x.c.symbol === p.symbol);
      health.set(p.id, { id: p.id, scoreNow: e ? e.v.score : null, security: e?.sec.status ?? 'UNKNOWN', securityFlags: e?.sec.flags ?? [], vsBtc90dPct: vsBtc[p.symbol]?.vsBtc90dPct ?? null });
    }
    const waiting = promotions.filter((pr) => pr.status === 'NO_SLOT').map((pr) => watch.find((w) => w.id === pr.id)?.score ?? 0);
    const activePositions = a.portfolio.dcaHoldings.filter((h) => h.valueUsd >= 1).length + positions.length;
    const discovery = suggestRemovals(positions, health, waiting.length ? Math.max(...waiting) : null, activePositions >= SLOT_HARD_CAP);
    const core = suggestHeldAltcoinRemovals(
      heldAlts.map((h) => {
        const e = evaluated.find((x) => x.c.symbol === h.asset.symbol.toUpperCase());
        return {
          symbol: h.asset.symbol,
          valueUsd: h.valueUsd,
          pnlPct: h.pnlUsdPct,
          vsBtc90dPct: vsBtc[h.asset.symbol]?.vsBtc90dPct ?? null,
          score: e ? e.v.score : null,
          weakFundamentals: a.scoring.bySymbol[h.asset.symbol]?.valueTrapStatus !== undefined && a.scoring.bySymbol[h.asset.symbol]?.valueTrapStatus !== 'NONE',
        };
      }),
    );
    return [...discovery, ...core];
  }, [positions, evaluated, promotions, watch, a.portfolio.dcaHoldings, heldAlts, vsBtc, a.scoring.bySymbol]);

  const confirmRemoval = useCallback(
    async (id: string) => {
      const s = removalSuggestions.find((x) => x.id === id);
      if (!s) return;
      if (s.kind === 'CORE_ALT') {
        const h = heldAlts.find((x) => `core:${x.asset.symbol}` === id);
        const next = [...confirmations.filter((x) => x.id !== id), { id, confirmedAt: new Date().toISOString(), exitPriceUsd: h?.priceUsd ?? 0, quantity: h?.quantity ?? 0 }];
        setConfirmations(next);
        write(LS.confirmations, next);
        await a.appendJournalEvent({
          tx_type: 'REMOVAL_CONFIRMED',
          asset_symbol: s.symbol as AdvisorSymbol,
          total_usd: h?.valueUsd ?? 0,
          note: `Potvrdený presun ${s.symbol} → ${s.targetSk} (${s.reasonSk})${s.realizesLoss ? ' · realizuje stratu' : ''}. Presun urobíš sám v peňaženke.`,
        });
        return;
      }
      const p = positions.find((x) => x.id === id);
      if (!p) return;
      const c: RemovalConfirmation = { id, confirmedAt: new Date().toISOString(), exitPriceUsd: p.lastPriceUsd, quantity: p.quantity };
      const next = [...confirmations.filter((x) => x.id !== id), c];
      setConfirmations(next);
      write(LS.confirmations, next);
      await a.appendJournalEvent({
        tx_type: 'REMOVAL_CONFIRMED',
        asset_symbol: p.symbol as AdvisorSymbol,
        total_usd: p.quantity * p.lastPriceUsd,
        note: `Potvrdený presun ${p.symbol} → ${s.targetSk} (${s.reasonSk}). Odobratie až keď Auto-Sync uvidí zostatok < $1.`,
      });
    },
    [positions, removalSuggestions, confirmations, a, heldAlts],
  );

  const realizedRemovedUsd = useMemo(() => Math.round(realized.reduce((s, r) => s + r.pnlUsd, 0) * 100) / 100, [realized]);

  return {
    watch,
    promotions,
    positions,
    removalSuggestions,
    confirmations,
    confirmRemoval,
    realized,
    realizedRemovedUsd,
    lastRemoved,
    usedNetworks,
    scanning: q.isFetching,
    scannedAt: q.dataUpdatedAt || null,
    rescan: () => void q.refetch(),
    vsBtc,
    heldAltValue: (symbol: string) => {
      const h = heldAlts.find((x) => x.asset.symbol === symbol);
      return h ? { qty: h.quantity, usd: h.valueUsd } : null;
    },
    lastKnown: false,
  };
}
