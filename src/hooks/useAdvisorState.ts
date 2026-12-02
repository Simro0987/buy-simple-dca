import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import {
  ASSET_MAP,
  DEFAULT_SYSTEM_STATE,
  isVaultAsset,
  type AdvisorLimitOrder,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type MarketCache,
  type SystemState,
} from '@/lib/advisorAssets';
import { isMarketCacheStale, syncLiveMarketData } from '@/lib/advisorMarketSync';
import { evaluateBtcCycle } from '@/lib/cycleEngine';
import { computeDynamicScores } from '@/lib/scoringEngine';
import { buildWeeklyExecutionPlan } from '@/lib/executionEngine';
import { derivePortfolioAndRotations } from '@/lib/rotationEngine';
import { evaluateCapitulationAndStressTest } from '@/lib/capitulationEngine';
import { evaluateVaultEngine } from '@/lib/vaultEngine';

const STORAGE_PREFIX = 'btc_cycle_advisor_v1';

function storageKey(uid: string, suffix: string): string {
  return `${STORAGE_PREFIX}:${uid}:${suffix}`;
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Dynamic Supabase query helper for the new advisor tables (typed via migration SQL)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export function useAdvisorState() {
  const { user } = useAuth();
  const uid = user?.id ?? 'anonymous';
  const isSupabaseAuthed = Boolean(user?.id && !user.id.startsWith('safe-'));

  const [systemState, setSystemState] = useState<SystemState>(() =>
    readLocal<SystemState>(storageKey(uid, 'system_state'), DEFAULT_SYSTEM_STATE),
  );
  const [transactions, setTransactions] = useState<AdvisorTransaction[]>(() =>
    readLocal<AdvisorTransaction[]>(storageKey(uid, 'transactions'), []),
  );
  const [limitOrders, setLimitOrders] = useState<AdvisorLimitOrder[]>(() =>
    readLocal<AdvisorLimitOrder[]>(storageKey(uid, 'limit_orders'), []),
  );
  const [marketCache, setMarketCache] = useState<MarketCache | null>(() =>
    readLocal<MarketCache | null>(storageKey(uid, 'market_cache'), null),
  );
  const [weeklyBudgetUsd, setWeeklyBudgetUsd] = useState<number>(() =>
    readLocal<number>(storageKey(uid, 'weekly_budget_usd'), 200),
  );

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [syncingMarket, setSyncingMarket] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudMode, setCloudMode] = useState<'SUPABASE' | 'LOCAL_CACHE'>('LOCAL_CACHE');

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Persist weekly budget locally
  const updateWeeklyBudgetUsd = useCallback(
    (val: number) => {
      const clean = Math.max(0, Number.isFinite(val) ? val : 0);
      setWeeklyBudgetUsd(clean);
      writeLocal(storageKey(uid, 'weekly_budget_usd'), clean);
    },
    [uid],
  );

  const persistSystemState = useCallback(
    async (next: SystemState) => {
      setSystemState(next);
      writeLocal(storageKey(uid, 'system_state'), next);
      if (isSupabaseAuthed) {
        try {
          await db.from('system_state').upsert({ user_id: uid, ...next }, { onConflict: 'user_id' });
        } catch {
          // Non-fatal if migration not yet applied
        }
      }
    },
    [uid, isSupabaseAuthed],
  );

  const updateSystemState = useCallback(
    async (patch: Partial<SystemState>) => {
      const next: SystemState = {
        ...systemState,
        ...patch,
        updated_at: new Date().toISOString(),
      };
      await persistSystemState(next);
    },
    [systemState, persistSystemState],
  );

  const syncMarket = useCallback(
    async (overrideHoldings?: { mstrBtcHoldings?: number; mstrDilutedShares?: number }) => {
      setSyncingMarket(true);
      setSyncError(null);
      try {
        const fresh = await syncLiveMarketData({
          mstrBtcHoldings: overrideHoldings?.mstrBtcHoldings ?? systemState.mstr_btc_holdings,
          mstrDilutedShares: overrideHoldings?.mstrDilutedShares ?? systemState.mstr_diluted_shares,
        });
        if (!mountedRef.current) return fresh;
        setMarketCache(fresh);
        writeLocal(storageKey(uid, 'market_cache'), fresh);
        return fresh;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Chyba načítania trhových dát';
        if (mountedRef.current) setSyncError(msg);
        return null;
      } finally {
        if (mountedRef.current) setSyncingMarket(false);
      }
    },
    [uid, systemState.mstr_btc_holdings, systemState.mstr_diluted_shares],
  );

  // Load initial data from Supabase (if tables exist) + refresh live market data
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setLoadingInitial(true);
      let loadedMarket: MarketCache | null = readLocal<MarketCache | null>(storageKey(uid, 'market_cache'), null);
      let loadedState: SystemState = readLocal<SystemState>(storageKey(uid, 'system_state'), DEFAULT_SYSTEM_STATE);

      if (isSupabaseAuthed) {
        try {
          const [stateRes, txRes, limRes, mktRes] = await Promise.all([
            db.from('system_state').select('*').eq('user_id', uid).maybeSingle(),
            db.from('transactions').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
            db.from('limit_orders').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
            db.from('market_cache').select('*').eq('id', 'latest').maybeSingle(),
          ]);

          if (!cancelled && !stateRes.error && !txRes.error && !limRes.error) {
            setCloudMode('SUPABASE');
            if (stateRes.data) {
              const { user_id: _u, ...rest } = stateRes.data;
              loadedState = { ...DEFAULT_SYSTEM_STATE, ...rest };
              setSystemState(loadedState);
              writeLocal(storageKey(uid, 'system_state'), loadedState);
            }
            if (Array.isArray(txRes.data)) {
              setTransactions(txRes.data as AdvisorTransaction[]);
              writeLocal(storageKey(uid, 'transactions'), txRes.data);
            }
            if (Array.isArray(limRes.data)) {
              setLimitOrders(limRes.data as AdvisorLimitOrder[]);
              writeLocal(storageKey(uid, 'limit_orders'), limRes.data);
            }
            if (mktRes?.data && mktRes.data.btc_price_usd) {
              loadedMarket = mktRes.data as MarketCache;
              setMarketCache(loadedMarket);
              writeLocal(storageKey(uid, 'market_cache'), loadedMarket);
            }
          }
        } catch {
          // Graceful local fallback when migration isn't pushed yet
        }
      }

      if (!cancelled) setLoadingInitial(false);

      // Always trigger a fresh live market sync if cache is missing or older than 5 minutes
      const needsFresh =
        !loadedMarket ||
        !loadedMarket.btc_price_usd ||
        Date.now() - new Date(loadedMarket.updated_at).getTime() > 5 * 60 * 1000;

      if (!cancelled && needsFresh) {
        await syncMarket({
          mstrBtcHoldings: loadedState.mstr_btc_holdings,
          mstrDilutedShares: loadedState.mstr_diluted_shares,
        });
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, isSupabaseAuthed]);

  // ── Pure deterministic engine chain ─────────────────────────────────────
  const preliminaryPortfolio = useMemo(
    () => derivePortfolioAndRotations(systemState, transactions, marketCache, null),
    [systemState, transactions, marketCache],
  );

  const cycle = useMemo(
    () => evaluateBtcCycle(systemState, marketCache, preliminaryPortfolio.coreBtcSharePct),
    [systemState, marketCache, preliminaryPortfolio.coreBtcSharePct],
  );

  const portfolio = useMemo(
    () => derivePortfolioAndRotations(systemState, transactions, marketCache, cycle),
    [systemState, transactions, marketCache, cycle],
  );

  const capitulation = useMemo(
    () => evaluateCapitulationAndStressTest(systemState, marketCache),
    [systemState, marketCache],
  );

  const scoring = useMemo(
    () => computeDynamicScores(marketCache, cycle, portfolio.dcaSharesPct, portfolio.hasAnyDcaHoldings),
    [marketCache, cycle, portfolio.dcaSharesPct, portfolio.hasAnyDcaHoldings],
  );

  const execution = useMemo(
    () => buildWeeklyExecutionPlan(weeklyBudgetUsd, systemState.cash_reserve_usd, marketCache, cycle, scoring),
    [weeklyBudgetUsd, systemState.cash_reserve_usd, marketCache, cycle, scoring],
  );

  const vault = useMemo(
    () => evaluateVaultEngine(systemState, marketCache, cycle, capitulation, portfolio.vaultQuantities),
    [systemState, marketCache, cycle, capitulation, portfolio.vaultQuantities],
  );

  const isStale = useMemo(() => isMarketCacheStale(marketCache), [marketCache]);

  // Persist hysteresis / phase state patches deterministically when BTC market data updates
  const lastPatchSigRef = useRef<string>('');
  useEffect(() => {
    if (!marketCache?.btc_price_usd || !cycle.statePatch) return;
    const sig = JSON.stringify(cycle.statePatch);
    if (sig === lastPatchSigRef.current) return;
    lastPatchSigRef.current = sig;
    void updateSystemState(cycle.statePatch);
  }, [cycle.statePatch, marketCache?.btc_price_usd, updateSystemState]);

  // ── Helper to insert transaction ────────────────────────────────────────
  const appendTransactions = useCallback(
    async (newTxs: AdvisorTransaction[]) => {
      const updated = [...newTxs, ...transactions];
      setTransactions(updated);
      writeLocal(storageKey(uid, 'transactions'), updated);
      if (isSupabaseAuthed) {
        try {
          await db.from('transactions').insert(newTxs.map((t) => ({ ...t, user_id: uid })));
        } catch {
          // non-fatal
        }
      }
    },
    [transactions, uid, isSupabaseAuthed],
  );

  const deleteTransaction = useCallback(
    async (txId: string) => {
      const updated = transactions.filter((t) => t.id !== txId);
      setTransactions(updated);
      writeLocal(storageKey(uid, 'transactions'), updated);
      if (isSupabaseAuthed) {
        try {
          await db.from('transactions').delete().eq('id', txId).eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }
    },
    [transactions, uid, isSupabaseAuthed],
  );

  // ── 1-Click Actions ─────────────────────────────────────────────────────
  const saveBrakeToReserve = useCallback(
    async (amountUsd: number) => {
      if (amountUsd <= 0) return;
      await updateSystemState({
        cash_reserve_usd: Number((systemState.cash_reserve_usd + amountUsd).toFixed(2)),
      });
    },
    [systemState.cash_reserve_usd, updateSystemState],
  );

  const recordMarketBuy = useCallback(
    async (params: {
      symbol: AdvisorSymbol;
      quantity: number;
      priceUsd: number;
      totalUsd: number;
      deductFromReserveUsd?: number;
      note?: string;
    }) => {
      const btcPrice = marketCache?.btc_price_usd ?? params.priceUsd;
      const safeBtc = btcPrice > 0 ? btcPrice : 1;
      const priceInBtc = params.symbol === 'BTC' ? 1 : params.priceUsd / safeBtc;
      const benchmarkBtcQty = isVaultAsset(params.symbol) ? 0 : params.totalUsd / safeBtc;

      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'BUY_DCA',
        asset_symbol: params.symbol,
        quantity: Number(params.quantity.toFixed(8)),
        price_usd: Number(params.priceUsd.toFixed(6)),
        total_usd: Number(params.totalUsd.toFixed(2)),
        btc_price_at_tx: Number(safeBtc.toFixed(2)),
        price_in_btc: Number(priceInBtc.toFixed(8)),
        benchmark_btc_qty: Number(benchmarkBtcQty.toFixed(8)),
        note: params.note ?? 'Market nákup (Advisor)',
      };
      await appendTransactions([tx]);

      const patch: Partial<SystemState> = {};
      if (params.symbol === 'BTC') {
        const nextWbtc = Number((systemState.defi_collateral_wbtc + params.quantity).toFixed(8));
        patch.defi_collateral_wbtc = nextWbtc;
        if (systemState.defi_initial_collateral_wbtc <= 0) {
          patch.defi_initial_collateral_wbtc = nextWbtc;
        }
      }
      if (params.deductFromReserveUsd && params.deductFromReserveUsd > 0) {
        patch.cash_reserve_usd = Number(Math.max(0, systemState.cash_reserve_usd - params.deductFromReserveUsd).toFixed(2));
      }
      if (Object.keys(patch).length > 0) await updateSystemState(patch);
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState, updateSystemState],
  );

  const createLimitOrder = useCallback(
    async (params: { symbol: AdvisorSymbol; targetPriceUsd: number; orderUsd: number }) => {
      const def = ASSET_MAP[params.symbol];
      const now = new Date();
      const expires = new Date(now.getTime() + 7 * 86400 * 1000);
      const order: AdvisorLimitOrder = {
        id: makeUuid(),
        created_at: now.toISOString(),
        expires_at: expires.toISOString(),
        asset_symbol: params.symbol,
        network: def.network,
        dex_venue: def.dexVenue,
        target_price_usd: Number(params.targetPriceUsd.toFixed(params.targetPriceUsd >= 100 ? 2 : 4)),
        order_usd: Number(params.orderUsd.toFixed(2)),
        status: 'OPEN',
        filled_at: null,
      };
      const updated = [order, ...limitOrders];
      setLimitOrders(updated);
      writeLocal(storageKey(uid, 'limit_orders'), updated);
      if (isSupabaseAuthed) {
        try {
          await db.from('limit_orders').insert({ ...order, user_id: uid });
        } catch {
          // non-fatal
        }
      }
    },
    [limitOrders, uid, isSupabaseAuthed],
  );

  const fillLimitOrder = useCallback(
    async (orderId: string, actualPriceUsd?: number) => {
      const order = limitOrders.find((o) => o.id === orderId);
      if (!order || order.status !== 'OPEN') return;
      const fillPrice = actualPriceUsd && actualPriceUsd > 0 ? actualPriceUsd : order.target_price_usd;
      const qty = fillPrice > 0 ? order.order_usd / fillPrice : 0;
      const btcPrice = marketCache?.btc_price_usd ?? fillPrice;
      const safeBtc = btcPrice > 0 ? btcPrice : 1;
      const filledAt = new Date().toISOString();

      const updatedOrders = limitOrders.map((o) =>
        o.id === orderId ? { ...o, status: 'FILLED' as const, filled_at: filledAt } : o,
      );
      setLimitOrders(updatedOrders);
      writeLocal(storageKey(uid, 'limit_orders'), updatedOrders);
      if (isSupabaseAuthed) {
        try {
          await db.from('limit_orders').update({ status: 'FILLED', filled_at: filledAt }).eq('id', orderId).eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }

      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: filledAt,
        tx_type: 'BUY_LIMIT',
        asset_symbol: order.asset_symbol,
        quantity: Number(qty.toFixed(8)),
        price_usd: Number(fillPrice.toFixed(6)),
        total_usd: order.order_usd,
        btc_price_at_tx: Number(safeBtc.toFixed(2)),
        price_in_btc: Number((order.asset_symbol === 'BTC' ? 1 : fillPrice / safeBtc).toFixed(8)),
        benchmark_btc_qty: isVaultAsset(order.asset_symbol) ? 0 : Number((order.order_usd / safeBtc).toFixed(8)),
        note: `Vyplnený 7D limit (${order.dex_venue})`,
      };
      await appendTransactions([tx]);

      if (order.asset_symbol === 'BTC') {
        const nextWbtc = Number((systemState.defi_collateral_wbtc + qty).toFixed(8));
        await updateSystemState({
          defi_collateral_wbtc: nextWbtc,
          defi_initial_collateral_wbtc:
            systemState.defi_initial_collateral_wbtc > 0 ? systemState.defi_initial_collateral_wbtc : nextWbtc,
        });
      }
    },
    [limitOrders, marketCache?.btc_price_usd, uid, isSupabaseAuthed, appendTransactions, systemState, updateSystemState],
  );

  const expireLimitOrderAndRefund = useCallback(
    async (orderId: string) => {
      const order = limitOrders.find((o) => o.id === orderId);
      if (!order || order.status !== 'OPEN') return;
      const updatedOrders = limitOrders.map((o) =>
        o.id === orderId ? { ...o, status: 'EXPIRED' as const } : o,
      );
      setLimitOrders(updatedOrders);
      writeLocal(storageKey(uid, 'limit_orders'), updatedOrders);
      if (isSupabaseAuthed) {
        try {
          await db.from('limit_orders').update({ status: 'EXPIRED' }).eq('id', orderId).eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }
      await updateSystemState({
        cash_reserve_usd: Number((systemState.cash_reserve_usd + order.order_usd).toFixed(2)),
      });
    },
    [limitOrders, uid, isSupabaseAuthed, systemState.cash_reserve_usd, updateSystemState],
  );

  const recordRotation = useCallback(
    async (params: {
      fromSymbol: AdvisorSymbol;
      rotateQty: number;
      rotateUsd: number;
      targetSymbol: 'BTC' | 'sUSDS';
    }) => {
      const btcPrice = marketCache?.btc_price_usd ?? 1;
      const fromPrice = params.rotateQty > 0 ? params.rotateUsd / params.rotateQty : 0;
      const nowIso = new Date().toISOString();

      const txs: AdvisorTransaction[] = [
        {
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'ROTATE_TO_BTC',
          asset_symbol: params.fromSymbol,
          quantity: Number(params.rotateQty.toFixed(6)),
          price_usd: Number(fromPrice.toFixed(6)),
          total_usd: Number(params.rotateUsd.toFixed(2)),
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((fromPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: `Rotácia ${params.fromSymbol} → ${params.targetSymbol}`,
        },
      ];

      if (params.targetSymbol === 'BTC') {
        const gainedWbtc = params.rotateUsd / btcPrice;
        await updateSystemState({
          defi_collateral_wbtc: Number((systemState.defi_collateral_wbtc + gainedWbtc).toFixed(8)),
        });
      } else {
        const susdsPrice = marketCache?.payload?.assets?.sUSDS?.price_usd ?? 1;
        const gainedSusds = params.rotateUsd / (susdsPrice > 0 ? susdsPrice : 1);
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'ROTATE_TO_BTC',
          asset_symbol: 'sUSDS',
          quantity: Number(gainedSusds.toFixed(4)),
          price_usd: Number(susdsPrice.toFixed(4)),
          total_usd: Number(params.rotateUsd.toFixed(2)),
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((susdsPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: `Prijaté sUSDS z rotácie ${params.fromSymbol} (S_BTC ≥ 78)`,
        });
      }

      await appendTransactions(txs);
    },
    [marketCache, systemState.defi_collateral_wbtc, updateSystemState, appendTransactions],
  );

  const confirmColdStorageMove = useCallback(
    async (btcAmount: number) => {
      const move = Math.min(systemState.defi_collateral_wbtc, Math.max(0, btcAmount));
      if (move <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 0;
      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'COLD_STORAGE_MOVE',
        asset_symbol: 'BTC',
        quantity: Number(move.toFixed(8)),
        price_usd: Number(btcPrice.toFixed(2)),
        total_usd: Number((move * btcPrice).toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: 1,
        benchmark_btc_qty: 0,
        note: 'Presun ARB WBTC → Cold Storage (67/33 pravidlo)',
      };
      await appendTransactions([tx]);
      await updateSystemState({
        defi_collateral_wbtc: Number(Math.max(0, systemState.defi_collateral_wbtc - move).toFixed(8)),
        cold_storage_btc: Number((systemState.cold_storage_btc + move).toFixed(8)),
      });
    },
    [systemState.defi_collateral_wbtc, systemState.cold_storage_btc, marketCache?.btc_price_usd, appendTransactions, updateSystemState],
  );

  // ── Vault 80/20 1-Click Actions (Prompt 4) ──────────────────────────────
  const recordVaultDripOut = useCallback(
    async (amountUsd: number) => {
      if (cycle.noSellLock || amountUsd <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 0;
      if (btcPrice <= 0) return;
      const susdsPrice = marketCache?.payload?.assets?.sUSDS?.price_usd ?? 1;
      const wbtcSold = Math.min(systemState.defi_collateral_wbtc, amountUsd / btcPrice);
      const actualUsd = wbtcSold * btcPrice;
      const susdsQty = actualUsd / (susdsPrice > 0 ? susdsPrice : 1);
      const addPendingSolana = Number((actualUsd * 0.35).toFixed(2));

      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'DRIP_OUT_VAULT',
        asset_symbol: 'sUSDS',
        quantity: Number(susdsQty.toFixed(4)),
        price_usd: Number(susdsPrice.toFixed(4)),
        total_usd: Number(actualUsd.toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: Number((susdsPrice / btcPrice).toFixed(8)),
        benchmark_btc_qty: 0,
        note: `Odliv ${wbtcSold.toFixed(6)} ARB WBTC → sUSDS (65 % ostáva / 35 % = $${addPendingSolana.toFixed(0)} Solana bridge)`,
      };
      await appendTransactions([tx]);
      await updateSystemState({
        defi_collateral_wbtc: Number(Math.max(0, systemState.defi_collateral_wbtc - wbtcSold).toFixed(8)),
        pending_solana_bridge_usd: Number((systemState.pending_solana_bridge_usd + addPendingSolana).toFixed(2)),
      });
    },
    [cycle.noSellLock, marketCache, systemState, appendTransactions, updateSystemState],
  );

  const recordVaultBridge = useCallback(
    async (bridgeUsd: number) => {
      if (bridgeUsd <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 1;
      const assets = marketCache?.payload?.assets;
      const susdsPrice = assets?.sUSDS?.price_usd ?? 1;
      const gldxPrice = assets?.GLDx?.price_usd ?? 0;
      const spyxPrice = assets?.SPYx?.price_usd ?? 0;
      const brkPrice = assets?.['BRK.Bx']?.price_usd ?? 0;

      const gldxUsd = Number(((bridgeUsd * 42.86) / 100).toFixed(2));
      const spyxUsd = Number(((bridgeUsd * 37.14) / 100).toFixed(2));
      const brkUsd = Number(Math.max(0, bridgeUsd - gldxUsd - spyxUsd).toFixed(2));
      const nowIso = new Date().toISOString();

      const txs: AdvisorTransaction[] = [
        {
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'VAULT_BRIDGE',
          asset_symbol: 'sUSDS',
          quantity: Number((bridgeUsd / (susdsPrice > 0 ? susdsPrice : 1)).toFixed(4)),
          price_usd: Number(susdsPrice.toFixed(4)),
          total_usd: Number(bridgeUsd.toFixed(2)),
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((susdsPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: `Dávkový bridge sUSDS (ARB) → Solana ($${bridgeUsd.toFixed(0)})`,
        },
      ];

      if (gldxPrice > 0) {
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'VAULT_BRIDGE',
          asset_symbol: 'GLDx',
          quantity: Number((gldxUsd / gldxPrice).toFixed(6)),
          price_usd: Number(gldxPrice.toFixed(4)),
          total_usd: gldxUsd,
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((gldxPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: 'Solana bridge nákup GLDx (42.86 %)',
        });
      }
      if (spyxPrice > 0) {
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'VAULT_BRIDGE',
          asset_symbol: 'SPYx',
          quantity: Number((spyxUsd / spyxPrice).toFixed(6)),
          price_usd: Number(spyxPrice.toFixed(4)),
          total_usd: spyxUsd,
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((spyxPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: 'Solana bridge nákup SPYx (37.14 % · Trvalý majetok)',
        });
      }
      if (brkPrice > 0) {
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'VAULT_BRIDGE',
          asset_symbol: 'BRK.Bx',
          quantity: Number((brkUsd / brkPrice).toFixed(6)),
          price_usd: Number(brkPrice.toFixed(4)),
          total_usd: brkUsd,
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((brkPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: 'Solana bridge nákup BRK.Bx (20.00 % · Trvalý majetok)',
        });
      }

      await appendTransactions(txs);
      await updateSystemState({
        pending_solana_bridge_usd: Number(Math.max(0, systemState.pending_solana_bridge_usd - bridgeUsd).toFixed(2)),
      });
    },
    [marketCache, systemState.pending_solana_bridge_usd, appendTransactions, updateSystemState],
  );

  const recordVaultDripIn = useCallback(
    async (params: { fromSusdsUsd: number; fromGldxUsd: number }) => {
      const totalUsd = params.fromSusdsUsd + params.fromGldxUsd;
      if (totalUsd <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 0;
      if (btcPrice <= 0) return;
      const assets = marketCache?.payload?.assets;
      const susdsPrice = assets?.sUSDS?.price_usd ?? 1;
      const gldxPrice = assets?.GLDx?.price_usd ?? 1;
      const nowIso = new Date().toISOString();

      const txs: AdvisorTransaction[] = [];
      if (params.fromSusdsUsd > 0) {
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'DRIP_IN_BTC',
          asset_symbol: 'sUSDS',
          quantity: Number((params.fromSusdsUsd / (susdsPrice > 0 ? susdsPrice : 1)).toFixed(4)),
          price_usd: Number(susdsPrice.toFixed(4)),
          total_usd: Number(params.fromSusdsUsd.toFixed(2)),
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((susdsPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: 'Prítok z Bear-munície (sUSDS) → ARB WBTC',
        });
      }
      if (params.fromGldxUsd > 0 && gldxPrice > 0) {
        txs.push({
          id: makeUuid(),
          created_at: nowIso,
          tx_type: 'DRIP_IN_BTC',
          asset_symbol: 'GLDx',
          quantity: Number((params.fromGldxUsd / gldxPrice).toFixed(6)),
          price_usd: Number(gldxPrice.toFixed(4)),
          total_usd: Number(params.fromGldxUsd.toFixed(2)),
          btc_price_at_tx: Number(btcPrice.toFixed(2)),
          price_in_btc: Number((gldxPrice / btcPrice).toFixed(8)),
          benchmark_btc_qty: 0,
          note: 'Prítok z Bear-munície (GLDx) → ARB WBTC',
        });
      }

      const addedWbtc = totalUsd / btcPrice;
      await appendTransactions(txs);
      await updateSystemState({
        defi_collateral_wbtc: Number((systemState.defi_collateral_wbtc + addedWbtc).toFixed(8)),
      });
    },
    [marketCache, systemState.defi_collateral_wbtc, appendTransactions, updateSystemState],
  );

  return {
    systemState,
    transactions,
    limitOrders,
    marketCache,
    weeklyBudgetUsd,
    updateWeeklyBudgetUsd,
    loadingInitial,
    syncingMarket,
    syncError,
    isStale,
    cloudMode,
    cycle,
    capitulation,
    scoring,
    execution,
    portfolio,
    vault,
    syncMarket,
    updateSystemState,
    saveBrakeToReserve,
    recordMarketBuy,
    createLimitOrder,
    fillLimitOrder,
    expireLimitOrderAndRefund,
    deleteTransaction,
    recordRotation,
    confirmColdStorageMove,
    recordVaultDripOut,
    recordVaultBridge,
    recordVaultDripIn,
  };
}
