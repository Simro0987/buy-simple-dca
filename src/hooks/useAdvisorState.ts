import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { evaluateLimitAutoFills } from '@/lib/limitAutoFill';
import { useAuth } from '@/hooks/useAuth';
import {
  ALL_DCA_ASSETS,
  ASSET_MAP,
  DEFAULT_ACTIVE_DCA_SYMBOLS,
  DEFAULT_SYSTEM_STATE,
  isVaultAsset,
  type AdvisorLimitOrder,
  type AdvisorSymbol,
  type AdvisorTransaction,
  type AiBriefingRow,
  type AlertNotificationLogRow,
  type MarketCache,
  type ProtocolAlertRow,
  type SanitizedHeadlineItem,
  type SystemState,
} from '@/lib/advisorAssets';
import {
  invokeGenerateAiBriefing,
  isMarketCacheStale,
  syncLiveMarketData,
  syncSecuritySentinel,
  triggerTelegramAlert,
} from '@/lib/advisorMarketSync';
import type { ParsedImportRow } from '@/lib/portfolioImport';
import {
  computeWalletLedgerDrift,
  deriveAutoDiscoveredPortfolioTokens,
  syncWalletsReadOnly,
  validatePublicWalletAddress,
  type AutoDiscoveredHolding,
  type PortfolioDriftItem,
  type UserWalletRow,
  type WalletType,
  type WalletSyncSnapshot,
} from '@/lib/walletSync';
import {
  DEFAULT_VAULT_SECRETS_STATUS,
  deleteVaultSecret,
  fetchVaultSecretsStatus,
  saveVaultSecrets,
  type UpsertSecretsPayload,
  type VaultSecretsStatus,
} from '@/lib/aiProviderConfig';
import {
  fetchLiveNewsRadar,
  isNewsRadarCacheFresh,
  normalizeNewsRadarResponse,
  translateNewsItemsToSlovak,
  type NewsRadarResponse,
} from '@/lib/newsRadar';
import { evaluateBtcCycle } from '@/lib/cycleEngine';
import { computeDynamicScores } from '@/lib/scoringEngine';
import { buildWeeklyExecutionPlan } from '@/lib/executionEngine';
import { buildBenchmarkTimeSeries, derivePortfolioAndRotations } from '@/lib/rotationEngine';
import { evaluateCapitulationAndStressTest } from '@/lib/capitulationEngine';
import { evaluateVaultEngine } from '@/lib/vaultEngine';
import { evaluateDefiSaverLeverage } from '@/lib/leverageEngine';
import { summarizeSentinelAlerts } from '@/lib/sentinelEngine';
import { checkDailyBriefingQuota } from '@/lib/briefingSanitizer';
import { dampMap, dynamicCapPct, type DampedValue } from '@/lib/phase1/curves';
import { altExitCapFactor, isAltCategory } from '@/lib/phase6/profitDrip';
import { applyMnavFallback, type LastKnown } from '@/lib/phase1/lastKnown';
import { carryForWeek, computeRealizedProfits, isoWeekKey, type CarryOver } from '@/lib/phase1/realized';
import type { LeverageAssetKey } from '@/lib/phase1/leverage';
import type { BatchRouteKey } from '@/lib/phase1/batchTransfers';

export interface Phase1LeveragePosition {
  collateralQty: number;
  debtUsd: number;
}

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

function snapDefi(w: UserWalletRow) {
  return (w.last_sync_snapshot as WalletSyncSnapshot | undefined)?.defiSaver ?? undefined;
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Dynamic Supabase query helper for the advisor tables
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface NetWorthVsInvestedPoint {
  date?: string;
  label: string;
  createdAtIso?: string;
  netWorthUsd: number;
  investedUsd: number;
}

export interface BriefingUnconfiguredPreview {
  macroShieldActive: boolean;
  macroShieldReasons: string[];
  macroShieldGuidanceSk: string;
  sanitizedHeadlines: SanitizedHeadlineItem[];
  newsSourceStatus: 'OK' | 'UNAVAILABLE';
}

export function useAdvisorState() {
  const { user } = useAuth();
  const uid = user?.id ?? 'anonymous';
  const isSupabaseAuthed = Boolean(user?.id && !user.id.startsWith('safe-'));

  const [systemState, setSystemState] = useState<SystemState>(() => ({
    ...DEFAULT_SYSTEM_STATE,
    ...readLocal<Partial<SystemState>>(storageKey(uid, 'system_state'), DEFAULT_SYSTEM_STATE),
  }));
  const [transactions, setTransactions] = useState<AdvisorTransaction[]>(() =>
    readLocal<AdvisorTransaction[]>(storageKey(uid, 'transactions'), []),
  );
  const [limitOrders, setLimitOrders] = useState<AdvisorLimitOrder[]>(() =>
    readLocal<AdvisorLimitOrder[]>(storageKey(uid, 'limit_orders'), []),
  );
  const [rawMarketCache, setMarketCache] = useState<MarketCache | null>(() =>
    readLocal<MarketCache | null>(storageKey(uid, 'market_cache'), null),
  );
  // Phase 4: ONE mNAV fallback for every consumer — outside NASDAQ hours / API gaps the last valid
  // mNAV (> 0, persisted in localStorage) replaces 0 / null and is flagged `mstr_mnav_is_last_known`.
  const mnavLastKnownRef = useRef<LastKnown | null>(
    readLocal<LastKnown | null>(storageKey(uid, 'phase1_mnav_last_known'), null),
  );
  const mnavApplied = useMemo(() => applyMnavFallback(rawMarketCache, mnavLastKnownRef.current), [rawMarketCache]);
  const marketCache = mnavApplied.market;
  useEffect(() => {
    if (mnavApplied.next && !mnavApplied.isLastKnown && mnavApplied.next !== mnavLastKnownRef.current) {
      mnavLastKnownRef.current = mnavApplied.next;
      writeLocal(storageKey(uid, 'phase1_mnav_last_known'), mnavApplied.next);
    }
  }, [mnavApplied, uid]);
  const [protocolAlerts, setProtocolAlerts] = useState<ProtocolAlertRow[]>(() =>
    readLocal<ProtocolAlertRow[]>(storageKey(uid, 'protocol_alerts'), []),
  );
  const [aiBriefings, setAiBriefings] = useState<AiBriefingRow[]>(() =>
    readLocal<AiBriefingRow[]>(storageKey(uid, 'ai_briefings'), []),
  );
  const [telegramLogs, setTelegramLogs] = useState<AlertNotificationLogRow[]>(() =>
    readLocal<AlertNotificationLogRow[]>(storageKey(uid, 'telegram_logs'), []),
  );
  const [weeklyBudgetUsd, setWeeklyBudgetUsd] = useState<number>(() =>
    readLocal<number>(storageKey(uid, 'weekly_budget_usd'), 200),
  );

  const [loadingInitial, setLoadingInitial] = useState(true);
  const [syncingMarket, setSyncingMarket] = useState(false);
  const [syncingSentinel, setSyncingSentinel] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudMode, setCloudMode] = useState<'SUPABASE' | 'LOCAL_CACHE'>('LOCAL_CACHE');

  const [generatingBriefing, setGeneratingBriefing] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [briefingUnconfigured, setBriefingUnconfigured] = useState<BriefingUnconfiguredPreview | null>(null);

  const [testingTelegram, setTestingTelegram] = useState(false);
  const [telegramStatusMsg, setTelegramStatusMsg] = useState<string | null>(null);

  // Phase 4.10: Read-Only Multi-Wallet, Dual AI Vault & Live News Radar
  const [userWallets, setUserWallets] = useState<UserWalletRow[]>(() =>
    readLocal<UserWalletRow[]>(storageKey(uid, 'user_wallets'), []),
  );
  const [syncingWallets, setSyncingWallets] = useState(false);
  const [discoveredAvgPriceOverrides, setDiscoveredAvgPriceOverrides] = useState<Record<string, number>>(() =>
    readLocal<Record<string, number>>(storageKey(uid, 'discovered_avg_prices'), {}),
  );
  const [vaultSecrets, setVaultSecrets] = useState<VaultSecretsStatus>(DEFAULT_VAULT_SECRETS_STATUS);
  const [savingSecrets, setSavingSecrets] = useState(false);
  const [secretsStatusMsg, setSecretsStatusMsg] = useState<string | null>(null);
  const [newsRadar, setNewsRadar] = useState<NewsRadarResponse | null>(() =>
    normalizeNewsRadarResponse(
      readLocal<NewsRadarResponse | null>(storageKey(uid, 'news_radar'), null),
    ),
  );
  const [loadingNewsRadar, setLoadingNewsRadar] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const activeDcaSymbols = useMemo<AdvisorSymbol[]>(() => {
    const raw = systemState.active_dca_symbols;
    if (!Array.isArray(raw) || raw.length === 0) return [...DEFAULT_ACTIVE_DCA_SYMBOLS];
    const set = new Set<AdvisorSymbol>(['BTC']);
    for (const s of raw) {
      if (ALL_DCA_ASSETS.some((a) => a.symbol === s)) set.add(s);
    }
    return Array.from(set);
  }, [systemState.active_dca_symbols]);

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
          const { active_dca_symbols: _a, ...dbPayload } = next;
          await db.from('system_state').upsert({ user_id: uid, ...dbPayload }, { onConflict: 'user_id' });
        } catch {
          // Non-fatal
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

  const runSentinelNow = useCallback(async () => {
    setSyncingSentinel(true);
    try {
      const alerts = await syncSecuritySentinel(protocolAlerts);
      if (!mountedRef.current) return alerts;
      if (alerts.length > 0) {
        setProtocolAlerts(alerts);
        writeLocal(storageKey(uid, 'protocol_alerts'), alerts);
      }
      return alerts;
    } catch {
      return protocolAlerts;
    } finally {
      if (mountedRef.current) setSyncingSentinel(false);
    }
  }, [protocolAlerts, uid]);

  const syncMarket = useCallback(
    async (overrideHoldings?: {
      mstrBtcHoldings?: number;
      mstrDilutedShares?: number;
      activeSymbols?: AdvisorSymbol[];
      skipSentinel?: boolean;
    }) => {
      setSyncingMarket(true);
      setSyncError(null);
      try {
        const marketPromise = syncLiveMarketData({
          mstrBtcHoldings: overrideHoldings?.mstrBtcHoldings ?? systemState.mstr_btc_holdings,
          mstrDilutedShares: overrideHoldings?.mstrDilutedShares ?? systemState.mstr_diluted_shares,
          activeSymbols: overrideHoldings?.activeSymbols ?? activeDcaSymbols,
        });
        const sentinelPromise = overrideHoldings?.skipSentinel
          ? Promise.resolve(protocolAlerts)
          : runSentinelNow();

        const [fresh] = await Promise.all([marketPromise, sentinelPromise]);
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
    [uid, systemState.mstr_btc_holdings, systemState.mstr_diluted_shares, activeDcaSymbols, protocolAlerts, runSentinelNow],
  );

  // Initial load from Supabase + live market & sentinel refresh
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      setLoadingInitial(true);
      let loadedMarket: MarketCache | null = readLocal<MarketCache | null>(storageKey(uid, 'market_cache'), null);
      let loadedWallets: UserWalletRow[] = readLocal<UserWalletRow[]>(storageKey(uid, 'user_wallets'), []);
      let loadedState: SystemState = {
        ...DEFAULT_SYSTEM_STATE,
        ...readLocal<Partial<SystemState>>(storageKey(uid, 'system_state'), DEFAULT_SYSTEM_STATE),
      };

      if (isSupabaseAuthed) {
        try {
          const [stateRes, txRes, limRes, mktRes, sentinelRes, briefingRes, tgRes, walletsRes] = await Promise.all([
            db.from('system_state').select('*').eq('user_id', uid).maybeSingle(),
            db.from('transactions').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
            db.from('limit_orders').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
            db.from('market_cache').select('*').eq('id', 'latest').maybeSingle(),
            db.from('protocol_alerts').select('*').order('checked_at', { ascending: false }).limit(12),
            db.from('ai_briefings').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(15),
            db.from('alert_notifications_log').select('*').order('sent_at', { ascending: false }).limit(10),
            db.from('user_wallets').select('*').eq('user_id', uid).order('created_at', { ascending: false }),
          ]);

          if (!cancelled && !stateRes.error && !txRes.error && !limRes.error) {
            setCloudMode('SUPABASE');
            if (stateRes.data) {
              const { user_id: _u, ...rest } = stateRes.data;
              loadedState = { ...loadedState, ...rest };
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
            if (Array.isArray(sentinelRes?.data) && sentinelRes.data.length > 0) {
              // Keep latest row per protocol_key
              const byKey = new Map<string, ProtocolAlertRow>();
              for (const row of sentinelRes.data as ProtocolAlertRow[]) {
                if (!byKey.has(row.protocol_key)) byKey.set(row.protocol_key, row);
              }
              const latestAlerts = Array.from(byKey.values());
              setProtocolAlerts(latestAlerts);
              writeLocal(storageKey(uid, 'protocol_alerts'), latestAlerts);
            }
            if (Array.isArray(briefingRes?.data)) {
              setAiBriefings(briefingRes.data as AiBriefingRow[]);
              writeLocal(storageKey(uid, 'ai_briefings'), briefingRes.data);
            }
            if (Array.isArray(tgRes?.data)) {
              setTelegramLogs(tgRes.data as AlertNotificationLogRow[]);
              writeLocal(storageKey(uid, 'telegram_logs'), tgRes.data);
            }
            if (Array.isArray(walletsRes?.data)) {
              loadedWallets = walletsRes.data as UserWalletRow[];
              setUserWallets(loadedWallets);
              writeLocal(storageKey(uid, 'user_wallets'), loadedWallets);
            }
          }
          // Load masked encrypted vault status (never returns plaintext keys)
          const secStatus = await fetchVaultSecretsStatus();
          if (!cancelled) setVaultSecrets(secStatus);
        } catch {
          // Graceful local fallback
        }
      }

      if (!cancelled) setLoadingInitial(false);

      // Auto-load live multi-source RSS News Radar on load (cached 15 min in state/localStorage)
      if (!cancelled) {
        const cachedNews = normalizeNewsRadarResponse(
          readLocal<NewsRadarResponse | null>(storageKey(uid, 'news_radar'), null),
        );
        if (cachedNews && isNewsRadarCacheFresh(cachedNews)) {
          setNewsRadar(cachedNews);
          if (cachedNews.items.some((it) => !it.translatedSk)) {
            void translateNewsItemsToSlovak(cachedNews.items).then((translated) => {
              if (!cancelled && translated.length > 0) {
                const updated = { ...cachedNews, items: translated };
                setNewsRadar(updated);
                writeLocal(storageKey(uid, 'news_radar'), updated);
              }
            });
          }
        } else {
          setLoadingNewsRadar(true);
          fetchLiveNewsRadar()
            .then((freshNews) => {
              if (!cancelled && freshNews.items.length > 0) {
                setNewsRadar(freshNews);
                writeLocal(storageKey(uid, 'news_radar'), freshNews);
              }
            })
            .finally(() => {
              if (!cancelled) setLoadingNewsRadar(false);
            });
        }
      }

      // Phase 4.13: Full Auto-Sync on app load (market data + DeFi Saver + all connected read-only wallets)
      if (!cancelled) {
        const bgTasks: Promise<unknown>[] = [
          syncMarket({
            mstrBtcHoldings: loadedState.mstr_btc_holdings,
            mstrDilutedShares: loadedState.mstr_diluted_shares,
          }),
        ];

        if (loadedWallets.length > 0) {
          bgTasks.push(
            (async () => {
              setSyncingWallets(true);
              try {
                const synced = await syncWalletsReadOnly(loadedWallets);
                if (cancelled || !mountedRef.current) return;
                setUserWallets(synced);
                writeLocal(storageKey(uid, 'user_wallets'), synced);
                // Automatically update live DeFi Saver collateral & debt if connected
                const defiSaverWallet = synced.find(
                  (w) =>
                    w.wallet_type === 'DEFI_SAVER_ARBITRUM' &&
                    snapDefi(w) &&
                    (snapDefi(w)!.collateralWbtc > 0 ||
                      snapDefi(w)!.debtUsdc > 0),
                );
                const liveDefi = (defiSaverWallet ? snapDefi(defiSaverWallet) : undefined);
                if (liveDefi) {
                  const nextState: SystemState = {
                    ...loadedState,
                    defi_collateral_wbtc: Number(liveDefi.collateralWbtc.toFixed(8)),
                    defi_initial_collateral_wbtc:
                      loadedState.defi_initial_collateral_wbtc > 0
                        ? loadedState.defi_initial_collateral_wbtc
                        : Number(liveDefi.collateralWbtc.toFixed(8)),
                    defi_debt_usdc: Number(liveDefi.debtUsdc.toFixed(2)),
                    updated_at: new Date().toISOString(),
                  };
                  await persistSystemState(nextState);
                }
              } finally {
                if (!cancelled && mountedRef.current) setSyncingWallets(false);
              }
            })(),
          );
        }

        void Promise.allSettled(bgTasks);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, isSupabaseAuthed]);

  // Keep latest refs for the 10-minute silent auto-refresh timer
  const userWalletsRef = useRef<UserWalletRow[]>(userWallets);
  userWalletsRef.current = userWallets;
  const systemStateRef = useRef<SystemState>(systemState);
  systemStateRef.current = systemState;

  // Phase 4.13: Silent background refresh every 10 minutes while active
  useEffect(() => {
    const TEN_MINUTES_MS = 10 * 60 * 1000;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const curState = systemStateRef.current;
      void syncMarket({
        mstrBtcHoldings: curState.mstr_btc_holdings,
        mstrDilutedShares: curState.mstr_diluted_shares,
      });
      const wallets = userWalletsRef.current;
      if (wallets.length > 0) {
        setSyncingWallets(true);
        void syncWalletsReadOnly(wallets)
          .then(async (synced) => {
            if (!mountedRef.current) return;
            setUserWallets(synced);
            writeLocal(storageKey(uid, 'user_wallets'), synced);
            const liveDefiW = synced.find(
              (w) =>
                w.wallet_type === 'DEFI_SAVER_ARBITRUM' &&
                snapDefi(w) &&
                (snapDefi(w)!.collateralWbtc > 0 ||
                  snapDefi(w)!.debtUsdc > 0),
            );
            const liveDefi = liveDefiW ? snapDefi(liveDefiW) : undefined;
            if (liveDefi) {
              await persistSystemState({
                ...systemStateRef.current,
                defi_collateral_wbtc: Number(liveDefi.collateralWbtc.toFixed(8)),
                defi_debt_usdc: Number(liveDefi.debtUsdc.toFixed(2)),
                updated_at: new Date().toISOString(),
              });
            }
          })
          .finally(() => {
            if (mountedRef.current) setSyncingWallets(false);
          });
      }
    }, TEN_MINUTES_MS);
    return () => clearInterval(interval);
  }, [uid, syncMarket, persistSystemState]);

  // ── Pure deterministic engine chain ─────────────────────────────────────
  const preliminaryPortfolio = useMemo(
    () => derivePortfolioAndRotations(systemState, transactions, marketCache, null, new Date(), activeDcaSymbols),
    [systemState, transactions, marketCache, activeDcaSymbols],
  );

  const cycle = useMemo(
    () => evaluateBtcCycle(systemState, marketCache, preliminaryPortfolio.coreBtcSharePct),
    [systemState, marketCache, preliminaryPortfolio.coreBtcSharePct],
  );

  // Phase 1: quick ALL / BTC ONLY switch for the weekly plan (persisted)
  const [btcOnly, setBtcOnlyState] = useState<boolean>(() => readLocal<boolean>(storageKey(uid, 'phase1_btc_only'), false));
  const setBtcOnly = useCallback(
    (v: boolean) => {
      setBtcOnlyState(v);
      writeLocal(storageKey(uid, 'phase1_btc_only'), v);
    },
    [uid],
  );

  // Phase 1: smooth dynamic caps over S_BTC, anti-whipsaw damped to max 2.5 pp / 24 h (persisted)
  const dampedCapsRef = useRef<Record<string, DampedValue>>(
    readLocal<Record<string, DampedValue>>(storageKey(uid, 'phase1_damped_caps'), {}),
  );
  const dampedCaps = useMemo(() => {
    const targets: Record<string, number> = {};
    for (const a of ALL_DCA_ASSETS) {
      const c = dynamicCapPct(a.portfolioCapPct, cycle.sBtc);
      // Phase 7: above S_BTC 70 Satellite / High-Beta caps glide smoothly toward 0 % (damped below)
      if (c !== null) targets[a.symbol] = isAltCategory(a.category) ? Math.round(c * altExitCapFactor(cycle.sBtc) * 100) / 100 : c;
    }
    return dampMap(dampedCapsRef.current, targets, Date.now());
  }, [cycle.sBtc]);
  useEffect(() => {
    dampedCapsRef.current = dampedCaps;
    writeLocal(storageKey(uid, 'phase1_damped_caps'), dampedCaps);
  }, [dampedCaps, uid]);
  const capsPct = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const [k, v] of Object.entries(dampedCaps)) out[k] = v.value;
    return out;
  }, [dampedCaps]);

  // Phase 1/4: MSTR mNAV — marketCache already carries the shared last-known fallback (see above)
  const mnav = { value: marketCache?.mstr_mnav ?? null };

  const portfolio = useMemo(
    () =>
      derivePortfolioAndRotations(
        systemState,
        transactions,
        marketCache && mnav.value !== null ? { ...marketCache, mstr_mnav: mnav.value } : marketCache,
        cycle,
        new Date(),
        activeDcaSymbols,
        capsPct,
      ),
    [systemState, transactions, marketCache, cycle, activeDcaSymbols, capsPct, mnav.value],
  );

  const capitulation = useMemo(
    () => evaluateCapitulationAndStressTest(systemState, marketCache),
    [systemState, marketCache],
  );

  const leverage = useMemo(
    () =>
      evaluateDefiSaverLeverage({
        coldStorageBtc: systemState.cold_storage_btc,
        defiCollateralWbtc: systemState.defi_collateral_wbtc,
        defiDebtUsdc: systemState.defi_debt_usdc,
        btcPriceUsd: marketCache?.btc_price_usd ?? 0,
        sBtc: cycle.sBtc,
        zoneId: cycle.zone.id,
        aaveUsdcBorrowApy: marketCache?.aave_usdc_borrow_apy ?? null,
        anchorPriceUsd: capitulation.anchorPriceUsd,
      }),
    [
      systemState.cold_storage_btc,
      systemState.defi_collateral_wbtc,
      systemState.defi_debt_usdc,
      marketCache?.btc_price_usd,
      marketCache?.aave_usdc_borrow_apy,
      cycle.sBtc,
      cycle.zone.id,
      capitulation.anchorPriceUsd,
    ],
  );

  const scoring = useMemo(
    () =>
      computeDynamicScores(
        marketCache,
        cycle,
        portfolio.dcaSharesPct,
        portfolio.hasAnyDcaHoldings,
        btcOnly ? (['BTC'] as AdvisorSymbol[]) : activeDcaSymbols,
        { capsPct, mnavLastKnown: mnav.value },
      ),
    [marketCache, cycle, portfolio.dcaSharesPct, portfolio.hasAnyDcaHoldings, activeDcaSymbols, capsPct, mnav.value, btcOnly],
  );

  // Phase 1: "Nenaplnil" → expired limit USD can be carried into next week's DCA budget
  const [carryOver, setCarryOver] = useState<CarryOver | null>(() =>
    readLocal<CarryOver | null>(storageKey(uid, 'phase1_carry_over'), null),
  );
  const carryUsd = carryForWeek(carryOver, new Date());
  const execution = useMemo(
    () => buildWeeklyExecutionPlan(weeklyBudgetUsd + carryUsd, systemState.cash_reserve_usd, marketCache, cycle, scoring),
    [weeklyBudgetUsd, carryUsd, systemState.cash_reserve_usd, marketCache, cycle, scoring],
  );
  const realizedProfits = useMemo(() => computeRealizedProfits(transactions), [transactions]);
  const [leveragePositions, setLeveragePositions] = useState<Partial<Record<LeverageAssetKey, Phase1LeveragePosition>>>(
    () => readLocal(storageKey(uid, 'phase1_leverage_positions'), {}),
  );

  const vault = useMemo(
    () => evaluateVaultEngine(systemState, marketCache, cycle, capitulation, portfolio.vaultQuantities),
    [systemState, marketCache, cycle, capitulation, portfolio.vaultQuantities],
  );

  const sentinelSummary = useMemo(() => summarizeSentinelAlerts(protocolAlerts), [protocolAlerts]);

  const benchmarkTimeSeries = useMemo(() => {
    const prices: Partial<Record<AdvisorSymbol, number>> = {};
    if (marketCache?.btc_price_usd) prices.BTC = marketCache.btc_price_usd;
    const assetsMap = marketCache?.payload?.assets;
    if (assetsMap) {
      for (const [sym, m] of Object.entries(assetsMap)) {
        if (m?.price_usd && m.price_usd > 0) prices[sym as AdvisorSymbol] = m.price_usd;
      }
    }
    return buildBenchmarkTimeSeries(transactions, prices, systemState);
  }, [transactions, marketCache, systemState]);

  // Phase 4.10: Dual-line "Celková hodnota vs. Vložený kapitál" series (derived strictly from real tx history)
  const netWorthVsInvestedSeries = useMemo(() => {
    const dcaTxs = [...transactions]
      .filter((t) => (t.tx_type === 'BUY_DCA' || t.tx_type === 'BUY_LIMIT') && !isVaultAsset(t.asset_symbol))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    if (dcaTxs.length < 2) return [];

    const livePrices: Partial<Record<AdvisorSymbol, number>> = {};
    if (marketCache?.btc_price_usd) livePrices.BTC = marketCache.btc_price_usd;
    for (const [sym, m] of Object.entries(marketCache?.payload?.assets ?? {})) {
      if (m?.price_usd && m.price_usd > 0) livePrices[sym as AdvisorSymbol] = m.price_usd;
    }

    let cumInvested = 0;
    const qtyBySym: Partial<Record<AdvisorSymbol, number>> = {};
    const lastSeenPx: Partial<Record<AdvisorSymbol, number>> = {};

    const points = dcaTxs.map((tx, idx) => {
      cumInvested += tx.total_usd;
      qtyBySym[tx.asset_symbol] = (qtyBySym[tx.asset_symbol] ?? 0) + tx.quantity;
      if (tx.price_usd > 0) lastSeenPx[tx.asset_symbol] = tx.price_usd;
      if (tx.btc_price_at_tx > 0) lastSeenPx.BTC = tx.btc_price_at_tx;

      const isFinal = idx === dcaTxs.length - 1;
      let netWorthUsd = 0;
      for (const [sym, q] of Object.entries(qtyBySym)) {
        const px = isFinal
          ? (livePrices[sym as AdvisorSymbol] ?? lastSeenPx[sym as AdvisorSymbol] ?? 0)
          : (lastSeenPx[sym as AdvisorSymbol] ?? livePrices[sym as AdvisorSymbol] ?? 0);
        netWorthUsd += (q ?? 0) * px;
      }

      const d = new Date(tx.created_at);
      const label = Number.isFinite(d.getTime())
        ? `${d.getDate()}.${d.getMonth() + 1}.`
        : `#${idx + 1}`;
      return {
        label,
        createdAtIso: tx.created_at,
        investedUsd: Number(cumInvested.toFixed(2)),
        netWorthUsd: Number(netWorthUsd.toFixed(2)),
      };
    });

    // Anchor final point with live net DCA equity so chart matches Hero Net Worth exactly
    if (points.length > 0 && portfolio.benchmark.totalDcaUsd > 0) {
      points[points.length - 1] = {
        ...points[points.length - 1],
        netWorthUsd: Number(portfolio.benchmark.totalDcaUsd.toFixed(2)),
      };
    }
    return points;
  }, [transactions, marketCache, portfolio.benchmark.totalDcaUsd]);

  // Phase 4.10: On-Chain vs. Ledger Drift Detector
  const walletDrift = useMemo(() => {
    const ledgerQuantities: Partial<Record<AdvisorSymbol, number>> = {
      BTC: portfolio.custody.coldStorageBtc + portfolio.custody.arbWbtc,
    };
    for (const h of portfolio.dcaHoldings) {
      if (h.asset.symbol !== 'BTC') ledgerQuantities[h.asset.symbol] = h.quantity;
    }
    for (const [sym, qty] of Object.entries(portfolio.vaultQuantities)) {
      if (typeof qty === 'number') ledgerQuantities[sym as AdvisorSymbol] = qty;
    }
    const pricesUsd: Partial<Record<AdvisorSymbol, number>> = {};
    if (marketCache?.btc_price_usd) pricesUsd.BTC = marketCache.btc_price_usd;
    for (const [sym, m] of Object.entries(marketCache?.payload?.assets ?? {})) {
      if (m?.price_usd && m.price_usd > 0) pricesUsd[sym as AdvisorSymbol] = m.price_usd;
    }
    return computeWalletLedgerDrift({
      wallets: userWallets,
      ledgerQuantities,
      pricesUsd,
    });
  }, [userWallets, portfolio.custody, portfolio.dcaHoldings, portfolio.vaultQuantities, marketCache]);

  // Phase 4.13: Auto-discovered unknown wallet tokens (value >= $1.00, marked 'Z peňaženky')
  const discoveredWalletTokens = useMemo<AutoDiscoveredHolding[]>(() => {
    const trackedPortfolioSymbols = new Set<string>(
      ALL_DCA_ASSETS.map((a) => a.symbol.toUpperCase()),
    );
    return deriveAutoDiscoveredPortfolioTokens({
      wallets: userWallets,
      trackedPortfolioSymbols,
      transactions,
      customAvgPriceOverrides: discoveredAvgPriceOverrides,
    });
  }, [userWallets, transactions, discoveredAvgPriceOverrides]);

  const updateDiscoveredAvgPrice = useCallback(
    (tokenKey: string, avgBuyPriceUsd: number) => {
      if (!Number.isFinite(avgBuyPriceUsd) || avgBuyPriceUsd <= 0) return;
      setDiscoveredAvgPriceOverrides((prev) => {
        const next = { ...prev, [tokenKey]: Number(avgBuyPriceUsd.toFixed(6)) };
        writeLocal(storageKey(uid, 'discovered_avg_prices'), next);
        return next;
      });
    },
    [uid],
  );

  const expiredOpenLimitsCount = useMemo(() => {
    const nowMs = Date.now();
    return limitOrders.filter((l) => l.status === 'OPEN' && new Date(l.expires_at).getTime() <= nowMs).length;
  }, [limitOrders]);

  const briefingQuota = useMemo(
    () => checkDailyBriefingQuota(aiBriefings.map((b) => b.created_at), new Date().toISOString(), 5),
    [aiBriefings],
  );

  const latestBriefing = aiBriefings[0] ?? null;

  const isStale = useMemo(() => isMarketCacheStale(marketCache), [marketCache]);

  const lastPatchSigRef = useRef<string>('');
  useEffect(() => {
    if (!marketCache?.btc_price_usd || !cycle.statePatch) return;
    const sig = JSON.stringify(cycle.statePatch);
    if (sig === lastPatchSigRef.current) return;
    lastPatchSigRef.current = sig;
    void updateSystemState(cycle.statePatch);
  }, [cycle.statePatch, marketCache?.btc_price_usd, updateSystemState]);

  // Phase 4.12: Automatic idempotent 7D Limit Auto-Fill on live price sync / app open
  const autoFillLockRef = useRef<string>('');
  useEffect(() => {
    if (!marketCache?.btc_price_usd || limitOrders.length === 0) return;
    const openOrders = limitOrders.filter((o) => o.status === 'OPEN');
    if (openOrders.length === 0) return;

    const livePricesUsd: Partial<Record<AdvisorSymbol, number>> = {
      BTC: marketCache.btc_price_usd,
    };
    for (const [sym, m] of Object.entries(marketCache.payload?.assets ?? {})) {
      if (m?.price_usd && m.price_usd > 0) livePricesUsd[sym as AdvisorSymbol] = m.price_usd;
    }

    const res = evaluateLimitAutoFills({
      limitOrders,
      livePricesUsd,
      btcPriceUsd: marketCache.btc_price_usd,
      existingTransactions: transactions,
    });
    if (res.matches.length === 0) return;

    const sig = res.matches.map((m) => m.orderId).sort().join(',');
    if (autoFillLockRef.current === sig) return;
    autoFillLockRef.current = sig;

    setLimitOrders(res.updatedLimitOrders);
    writeLocal(storageKey(uid, 'limit_orders'), res.updatedLimitOrders);

    const nextTxs = [...res.newTransactions, ...transactions];
    setTransactions(nextTxs);
    writeLocal(storageKey(uid, 'transactions'), nextTxs);

    if (isSupabaseAuthed) {
      for (const match of res.matches) {
        void db
          .from('limit_orders')
          .update({ status: 'FILLED', filled_at: new Date().toISOString() })
          .eq('id', match.orderId)
          .eq('user_id', uid);
      }
      void db.from('transactions').insert(res.newTransactions.map((t) => ({ ...t, user_id: uid })));
    }

    if (res.addedDefiWbtcQty > 0) {
      const nextWbtc = Number((systemState.defi_collateral_wbtc + res.addedDefiWbtcQty).toFixed(8));
      void updateSystemState({
        defi_collateral_wbtc: nextWbtc,
        defi_initial_collateral_wbtc:
          systemState.defi_initial_collateral_wbtc > 0 ? systemState.defi_initial_collateral_wbtc : nextWbtc,
      });
    }

    for (const match of res.matches) {
      toast.success(match.toastSk);
    }
  }, [
    marketCache,
    limitOrders,
    transactions,
    uid,
    isSupabaseAuthed,
    systemState.defi_collateral_wbtc,
    systemState.defi_initial_collateral_wbtc,
    updateSystemState,
  ]);

  // ── Transaction CRUD ────────────────────────────────────────────────────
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

  const updateTransaction = useCallback(
    async (
      txId: string,
      patch: { created_at: string; quantity: number; price_usd: number; total_usd: number; note: string | null },
    ) => {
      const existing = transactions.find((t) => t.id === txId);
      if (!existing) return;

      const safeBtc = existing.btc_price_at_tx > 0 ? existing.btc_price_at_tx : (marketCache?.btc_price_usd ?? 1);
      const nextPriceInBtc = existing.asset_symbol === 'BTC' ? 1 : patch.price_usd / safeBtc;
      const shouldKeepBench =
        (existing.tx_type === 'BUY_DCA' || existing.tx_type === 'BUY_LIMIT') &&
        !isVaultAsset(existing.asset_symbol);
      const nextBenchmarkBtc = shouldKeepBench
        ? patch.total_usd / safeBtc
        : existing.tx_type === 'AAVE_REPAY' && existing.benchmark_btc_qty > 0
          ? patch.total_usd / safeBtc
          : 0;

      const updatedTx: AdvisorTransaction = {
        ...existing,
        created_at: patch.created_at,
        quantity: Number(patch.quantity.toFixed(8)),
        price_usd: Number(patch.price_usd.toFixed(6)),
        total_usd: Number(patch.total_usd.toFixed(2)),
        price_in_btc: Number(nextPriceInBtc.toFixed(8)),
        benchmark_btc_qty: Number(nextBenchmarkBtc.toFixed(8)),
        note: patch.note,
      };

      const nextList = transactions.map((t) => (t.id === txId ? updatedTx : t));
      setTransactions(nextList);
      writeLocal(storageKey(uid, 'transactions'), nextList);
      if (isSupabaseAuthed) {
        try {
          await db
            .from('transactions')
            .update({
              created_at: updatedTx.created_at,
              quantity: updatedTx.quantity,
              price_usd: updatedTx.price_usd,
              total_usd: updatedTx.total_usd,
              price_in_btc: updatedTx.price_in_btc,
              benchmark_btc_qty: updatedTx.benchmark_btc_qty,
              note: updatedTx.note,
            })
            .eq('id', txId)
            .eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }
    },
    [transactions, marketCache?.btc_price_usd, uid, isSupabaseAuthed],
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
      coldAllocationUsd?: number;
      aaveAllocationUsd?: number;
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
        const hasSplit =
          typeof params.coldAllocationUsd === 'number' && typeof params.aaveAllocationUsd === 'number';
        const coldUsd = hasSplit ? Math.max(0, params.coldAllocationUsd!) : 0;
        const aaveUsd = hasSplit ? Math.max(0, params.aaveAllocationUsd!) : params.totalUsd;
        const addedAaveWbtc = safeBtc > 0 ? aaveUsd / safeBtc : params.quantity;
        const nextWbtc = Number((systemState.defi_collateral_wbtc + addedAaveWbtc).toFixed(8));
        patch.defi_collateral_wbtc = nextWbtc;
        if (systemState.defi_initial_collateral_wbtc <= 0 && nextWbtc > 0) {
          patch.defi_initial_collateral_wbtc = nextWbtc;
        }
        if (coldUsd > 0) {
          patch.pending_cold_storage_usd = Number(
            ((systemState.pending_cold_storage_usd ?? 0) + coldUsd).toFixed(2),
          );
          // Also accumulate BTC quantity in ARB staging until batch $1,000 hits hardware wallet
          const coldStagingBtc = safeBtc > 0 ? coldUsd / safeBtc : 0;
          patch.defi_collateral_wbtc = Number((nextWbtc + coldStagingBtc).toFixed(8));
        }
      }
      if (params.deductFromReserveUsd && params.deductFromReserveUsd > 0) {
        patch.cash_reserve_usd = Number(
          Math.max(0, systemState.cash_reserve_usd - params.deductFromReserveUsd).toFixed(2),
        );
      }
      if (Object.keys(patch).length > 0) await updateSystemState(patch);
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState, updateSystemState],
  );

  // Prompt 4.9.3: Manual portfolio holding entry with exact average buy price
  const recordManualHoldingEntry = useCallback(
    async (params: {
      symbol: AdvisorSymbol;
      quantity: number;
      avgBuyPriceUsd: number;
      executedAtIso: string;
      btcPriceAtTx: number;
      includeInBenchmark: boolean;
      note?: string;
    }) => {
      if (params.quantity <= 0 || params.avgBuyPriceUsd <= 0) return;
      const totalUsd = Number((params.quantity * params.avgBuyPriceUsd).toFixed(2));
      const safeBtc = params.btcPriceAtTx > 0 ? params.btcPriceAtTx : (marketCache?.btc_price_usd ?? params.avgBuyPriceUsd);
      const priceInBtc = params.symbol === 'BTC' ? 1 : safeBtc > 0 ? params.avgBuyPriceUsd / safeBtc : 0;
      const benchmarkBtcQty =
        params.includeInBenchmark && !isVaultAsset(params.symbol) && safeBtc > 0
          ? totalUsd / safeBtc
          : 0;

      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: params.executedAtIso,
        tx_type: 'BUY_DCA',
        asset_symbol: params.symbol,
        quantity: Number(params.quantity.toFixed(8)),
        price_usd: Number(params.avgBuyPriceUsd.toFixed(6)),
        total_usd: totalUsd,
        btc_price_at_tx: Number(safeBtc.toFixed(2)),
        price_in_btc: Number(priceInBtc.toFixed(8)),
        benchmark_btc_qty: Number(benchmarkBtcQty.toFixed(8)),
        note: params.note?.trim() || `Manuálny zápis (${params.symbol})`,
      };
      await appendTransactions([tx]);

      if (params.symbol === 'BTC') {
        await updateSystemState({
          cold_storage_btc: Number((systemState.cold_storage_btc + params.quantity).toFixed(8)),
        });
      }
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState.cold_storage_btc, updateSystemState],
  );

  // Prompt 4.9.3: Batch CSV / JSON portfolio import
  const importPortfolioTransactions = useCallback(
    async (params: { rows: ParsedImportRow[]; includeInBenchmark: boolean }) => {
      if (params.rows.length === 0) return 0;
      const liveBtc = marketCache?.btc_price_usd ?? 0;
      let addedBtcQty = 0;

      const newTxs: AdvisorTransaction[] = params.rows.map((row) => {
        const safeBtc = row.btc_price_at_tx > 0 ? row.btc_price_at_tx : liveBtc > 0 ? liveBtc : row.price_usd;
        const priceInBtc = row.symbol === 'BTC' ? 1 : safeBtc > 0 ? row.price_usd / safeBtc : 0;
        const benchmarkBtcQty =
          params.includeInBenchmark &&
          !isVaultAsset(row.symbol) &&
          (row.tx_type === 'BUY_DCA' || row.tx_type === 'BUY_LIMIT') &&
          safeBtc > 0
            ? row.total_usd / safeBtc
            : 0;

        if (row.symbol === 'BTC' && (row.tx_type === 'BUY_DCA' || row.tx_type === 'BUY_LIMIT')) {
          addedBtcQty += row.quantity;
        }

        return {
          id: makeUuid(),
          created_at: row.executed_at,
          tx_type: row.tx_type,
          asset_symbol: row.symbol,
          quantity: Number(row.quantity.toFixed(8)),
          price_usd: Number(row.price_usd.toFixed(6)),
          total_usd: Number(row.total_usd.toFixed(2)),
          btc_price_at_tx: Number(safeBtc.toFixed(2)),
          price_in_btc: Number(priceInBtc.toFixed(8)),
          benchmark_btc_qty: Number(benchmarkBtcQty.toFixed(8)),
          note: row.note || `Import (${row.symbol})`,
        };
      });

      await appendTransactions(newTxs);
      if (addedBtcQty > 0) {
        await updateSystemState({
          cold_storage_btc: Number((systemState.cold_storage_btc + addedBtcQty).toFixed(8)),
        });
      }
      return newTxs.length;
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState.cold_storage_btc, updateSystemState],
  );

  // Phase 4.5: Aave Boost / Repay & Staking Yield
  const recordAaveBoost = useCallback(
    async (params: { borrowUsdc: number; addedWbtc: number; note?: string }) => {
      if (params.borrowUsdc <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 1;
      const wbtcQty = params.addedWbtc > 0 ? params.addedWbtc : params.borrowUsdc / btcPrice;
      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'AAVE_BOOST',
        asset_symbol: 'BTC',
        quantity: Number(wbtcQty.toFixed(8)),
        price_usd: Number(btcPrice.toFixed(2)),
        total_usd: Number(params.borrowUsdc.toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: 1,
        benchmark_btc_qty: 0, // Leverage boost NEVER inflates 100% BTC Benchmark
        note: params.note || `Aave V3 Boost +$${params.borrowUsdc.toFixed(0)} USDC → +${wbtcQty.toFixed(6)} WBTC`,
      };
      await appendTransactions([tx]);
      await updateSystemState({
        defi_collateral_wbtc: Number((systemState.defi_collateral_wbtc + wbtcQty).toFixed(8)),
        defi_debt_usdc: Number((systemState.defi_debt_usdc + params.borrowUsdc).toFixed(2)),
      });
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState, updateSystemState],
  );

  const recordAaveRepay = useCallback(
    async (params: {
      repayUsdc: number;
      fromExternalCash: boolean;
      collateralWbtcSold?: number;
      note?: string;
    }) => {
      if (params.repayUsdc <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 1;
      const wbtcUsed = params.fromExternalCash
        ? 0
        : params.collateralWbtcSold && params.collateralWbtcSold > 0
          ? params.collateralWbtcSold
          : params.repayUsdc / btcPrice;

      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'AAVE_REPAY',
        asset_symbol: 'BTC',
        quantity: Number(wbtcUsed.toFixed(8)),
        price_usd: Number(btcPrice.toFixed(2)),
        total_usd: Number(params.repayUsdc.toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: 1,
        benchmark_btc_qty: params.fromExternalCash ? Number((params.repayUsdc / btcPrice).toFixed(8)) : 0,
        note:
          params.note ||
          (params.fromExternalCash
            ? `Aave V3 Repay $${params.repayUsdc.toFixed(0)} USDC z novej hotovosti`
            : `Aave V3 Repay $${params.repayUsdc.toFixed(0)} USDC z WBTC kolaterálu`),
      };
      await appendTransactions([tx]);
      await updateSystemState({
        defi_debt_usdc: Number(Math.max(0, systemState.defi_debt_usdc - params.repayUsdc).toFixed(2)),
        defi_collateral_wbtc: Number(Math.max(0, systemState.defi_collateral_wbtc - wbtcUsed).toFixed(8)),
      });
    },
    [marketCache?.btc_price_usd, appendTransactions, systemState, updateSystemState],
  );

  const recordStakingYield = useCallback(
    async (params: { symbol: AdvisorSymbol; quantity: number; note?: string }) => {
      if (params.quantity <= 0) return;
      const btcPrice = marketCache?.btc_price_usd ?? 1;
      const spotUsd = marketCache?.payload?.assets?.[params.symbol]?.price_usd ?? 0;
      const totalUsd = spotUsd > 0 ? params.quantity * spotUsd : 0;
      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: 'STAKING_YIELD',
        asset_symbol: params.symbol,
        quantity: Number(params.quantity.toFixed(6)),
        price_usd: Number(spotUsd.toFixed(4)),
        total_usd: Number(totalUsd.toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: Number((btcPrice > 0 ? spotUsd / btcPrice : 0).toFixed(8)),
        benchmark_btc_qty: 0, // Passive yield boosts Alpha without adding fiat cost basis
        note: params.note || `Staking výnos (${params.symbol})`,
      };
      await appendTransactions([tx]);
    },
    [marketCache, appendTransactions],
  );

  const toggleActiveDcaSymbol = useCallback(
    async (symbol: AdvisorSymbol) => {
      if (symbol === 'BTC') return; // Core BTC permanently locked ON
      const current = new Set<AdvisorSymbol>(activeDcaSymbols);
      const nextActive = !current.has(symbol);
      if (nextActive) current.add(symbol);
      else current.delete(symbol);
      const nextList = Array.from(current);
      await updateSystemState({ active_dca_symbols: nextList });
      if (isSupabaseAuthed) {
        try {
          await db.from('assets').update({ is_active: nextActive }).eq('symbol', symbol);
        } catch {
          // non-fatal
        }
      }
      if (nextActive) {
        // Fetch live prices for newly activated optional asset
        await syncMarket({ activeSymbols: nextList, skipSentinel: true });
      }
    },
    [activeDcaSymbols, updateSystemState, isSupabaseAuthed, syncMarket],
  );

  const testTelegramNow = useCallback(async () => {
    setTestingTelegram(true);
    setTelegramStatusMsg(null);
    try {
      const res = await triggerTelegramAlert('TEST');
      const msg = res.message_sk || (res.configured ? 'Test odoslaný.' : 'Telegram nie je nakonfigurovaný.');
      setTelegramStatusMsg(msg);
      return res;
    } finally {
      if (mountedRef.current) setTestingTelegram(false);
    }
  }, []);

  const generateBriefingNow = useCallback(async () => {
    if (!briefingQuota.allowed) {
      setBriefingError('Denný limit 5 AI brífingov bol vyčerpaný — skús znova po uvoľnení 24h okna.');
      return null;
    }
    setGeneratingBriefing(true);
    setBriefingError(null);
    try {
      const res = await invokeGenerateAiBriefing({
        activeSymbols: activeDcaSymbols,
        deterministicSnapshot: {
          s_btc: cycle.sBtc,
          cycle_phase: cycle.phase,
          zone: cycle.zone.id,
          no_sell_lock: cycle.noSellLock,
          aave_usdc_borrow_apy: marketCache?.aave_usdc_borrow_apy ?? null,
          target_leverage: leverage.targetLeverage,
          current_leverage: leverage.currentLeverage,
          sentinel_status: sentinelSummary.overallSeverity,
          expired_open_limits: expiredOpenLimitsCount,
          top_orders: execution.orders.map((o) => ({
            symbol: o.executionSymbol,
            total_usd: o.totalUsd,
            market_usd: o.marketUsd,
            limit_usd: o.limitUsd,
          })),
        },
      });

      if (!mountedRef.current) return null;

      if (res.error) {
        setBriefingError(res.error);
        return res;
      }

      if (!res.configured) {
        setBriefingUnconfigured({
          macroShieldActive: Boolean(res.macro_shield_active),
          macroShieldReasons: res.macro_shield_reasons ?? [],
          macroShieldGuidanceSk:
            res.macro_shield_guidance_sk ??
            'Deterministický Makro Shield a sanitizované správy sú aktívne.',
          sanitizedHeadlines: res.sanitized_headlines ?? [],
          newsSourceStatus: res.news_source_status ?? 'OK',
        });
        return res;
      }

      if (res.briefing) {
        setBriefingUnconfigured(null);
        const updated = [res.briefing, ...aiBriefings.filter((b) => b.id !== res.briefing!.id)].slice(0, 15);
        setAiBriefings(updated);
        writeLocal(storageKey(uid, 'ai_briefings'), updated);
      }
      return res;
    } finally {
      if (mountedRef.current) setGeneratingBriefing(false);
    }
  }, [
    briefingQuota.allowed,
    activeDcaSymbols,
    cycle,
    marketCache?.aave_usdc_borrow_apy,
    leverage,
    sentinelSummary.overallSeverity,
    expiredOpenLimitsCount,
    execution.orders,
    aiBriefings,
    uid,
  ]);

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
          await db
            .from('limit_orders')
            .update({ status: 'FILLED', filled_at: filledAt })
            .eq('id', orderId)
            .eq('user_id', uid);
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

  // ── Phase 1 journal actions (log-only; nothing is sent on-chain) ─────────
  const appendJournalEvent = useCallback(
    async (e: { tx_type: AdvisorTransaction['tx_type']; asset_symbol: AdvisorSymbol; total_usd: number; note: string }) => {
      const btcPrice = marketCache?.btc_price_usd ?? 0;
      const tx: AdvisorTransaction = {
        id: makeUuid(),
        created_at: new Date().toISOString(),
        tx_type: e.tx_type,
        asset_symbol: e.asset_symbol,
        quantity: 0,
        price_usd: 0,
        total_usd: Number(Math.max(0, e.total_usd).toFixed(2)),
        btc_price_at_tx: Number(btcPrice.toFixed(2)),
        price_in_btc: 0,
        benchmark_btc_qty: 0,
        note: e.note,
      };
      await appendTransactions([tx]);
    },
    [marketCache?.btc_price_usd, appendTransactions],
  );

  const markLimitUnfilled = useCallback(
    async (orderId: string, destination: 'NEXT_WEEK' | 'RESERVE') => {
      const order = limitOrders.find((o) => o.id === orderId);
      if (!order || order.status !== 'OPEN') return;
      const updatedOrders = limitOrders.map((o) => (o.id === orderId ? { ...o, status: 'EXPIRED' as const } : o));
      setLimitOrders(updatedOrders);
      writeLocal(storageKey(uid, 'limit_orders'), updatedOrders);
      if (isSupabaseAuthed) {
        try {
          await db.from('limit_orders').update({ status: 'EXPIRED' }).eq('id', orderId).eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }
      if (destination === 'RESERVE') {
        await updateSystemState({
          cash_reserve_usd: Number((systemState.cash_reserve_usd + order.order_usd).toFixed(2)),
        });
      } else {
        const now = new Date();
        const nextWeek = isoWeekKey(new Date(now.getTime() + 7 * 86400000));
        const prev = carryOver && carryOver.targetWeek === nextWeek ? carryOver.usd : 0;
        const next: CarryOver = { usd: Number((prev + order.order_usd).toFixed(2)), targetWeek: nextWeek };
        setCarryOver(next);
        writeLocal(storageKey(uid, 'phase1_carry_over'), next);
      }
      await appendJournalEvent({
        tx_type: 'LIMIT_UNFILLED',
        asset_symbol: order.asset_symbol,
        total_usd: order.order_usd,
        note: `Nenaplnil 7D limit ${order.asset_symbol} @ $${order.target_price_usd} → ${destination === 'RESERVE' ? 'cash rezerva' : 'ďalší týždeň'}`,
      });
    },
    [limitOrders, uid, isSupabaseAuthed, systemState.cash_reserve_usd, updateSystemState, carryOver, appendJournalEvent],
  );

  const updateLeveragePosition = useCallback(
    (key: LeverageAssetKey, pos: Phase1LeveragePosition) => {
      setLeveragePositions((prev) => {
        const next = { ...prev, [key]: { collateralQty: Math.max(0, pos.collateralQty), debtUsd: Math.max(0, pos.debtUsd) } };
        writeLocal(storageKey(uid, 'phase1_leverage_positions'), next);
        return next;
      });
    },
    [uid],
  );

  const recordLeverageCommand = useCallback(
    async (key: LeverageAssetKey, commandSk: string, usd: number) => {
      const sym: AdvisorSymbol = key === 'WBTC' ? 'BTC' : key === 'wstETH' ? 'wstETH' : 'SOL';
      await appendJournalEvent({ tx_type: 'DEFI_LEVERAGE', asset_symbol: sym, total_usd: usd, note: commandSk });
    },
    [appendJournalEvent],
  );

  const recordUnwindStep = useCallback(
    async (key: LeverageAssetKey, repayUsd: number, stepNo: number) => {
      if (repayUsd <= 0) return;
      const sym: AdvisorSymbol = key === 'WBTC' ? 'BTC' : key === 'wstETH' ? 'wstETH' : 'SOL';
      await appendJournalEvent({
        tx_type: key === 'WBTC' ? 'AAVE_REPAY' : 'DEFI_LEVERAGE',
        asset_symbol: sym,
        total_usd: repayUsd,
        note: `Unwind krok ${stepNo}/3 (${key}): splatenie dlhu $${repayUsd.toFixed(2)} USDC`,
      });
      if (key === 'WBTC') {
        await updateSystemState({
          defi_debt_usdc: Number(Math.max(0, systemState.defi_debt_usdc - repayUsd).toFixed(2)),
        });
      } else {
        const cur = leveragePositions[key];
        if (cur) updateLeveragePosition(key, { ...cur, debtUsd: Math.max(0, cur.debtUsd - repayUsd) });
      }
    },
    [appendJournalEvent, updateSystemState, systemState.defi_debt_usdc, leveragePositions, updateLeveragePosition],
  );

  const recordBatchTransfer = useCallback(
    async (routeKey: BatchRouteKey, usd: number, labelSk: string) => {
      const symMap: Record<BatchRouteKey, AdvisorSymbol> = {
        WBTC_TO_BTC: 'BTC',
        WSTETH_TO_ETH: 'wstETH',
        JITOSOL_TO_SOL: 'SOL',
        GLDX_TO_PAXG: 'GLDx',
        SUSDS_TO_SOLANA: 'sUSDS',
      };
      await appendJournalEvent({
        tx_type: 'BATCH_TRANSFER',
        asset_symbol: symMap[routeKey],
        total_usd: usd,
        note: `Dávkový presun potvrdený: ${labelSk} ($${usd.toFixed(2)})`,
      });
    },
    [appendJournalEvent],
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
        pending_cold_storage_usd: 0,
      });
    },
    [systemState.defi_collateral_wbtc, systemState.cold_storage_btc, marketCache?.btc_price_usd, appendTransactions, updateSystemState],
  );

  // ── Vault 80/20 1-Click Actions ─────────────────────────────────────────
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

  // ── Phase 4.10: Read-Only Multi-Wallet, Dual AI Vault & News Radar Actions ──
  const addUserWallet = useCallback(
    async (params: { label: string; walletType: WalletType; address: string }) => {
      const validation = validatePublicWalletAddress(params.walletType, params.address);
      if (!validation.valid) {
        return { ok: false, errorSk: validation.errorSk ?? 'Neplatná adresa peňaženky.' };
      }
      const cleanLabel = params.label.trim() || 'Moja peňaženka';
      const duplicate = userWallets.some(
        (w) =>
          w.wallet_type === params.walletType &&
          w.address.toLowerCase() === validation.normalizedAddress.toLowerCase(),
      );
      if (duplicate) {
        return { ok: false, errorSk: 'Táto peňaženka je už pridaná.' };
      }

      const newRow: UserWalletRow = {
        id: makeUuid(),
        user_id: uid,
        label: cleanLabel,
        wallet_type: params.walletType,
        address: validation.normalizedAddress,
        last_synced_at: null,
        last_sync_snapshot: {},
        created_at: new Date().toISOString(),
      };

      const next = [newRow, ...userWallets];
      setUserWallets(next);
      writeLocal(storageKey(uid, 'user_wallets'), next);

      if (isSupabaseAuthed) {
        try {
          await db.from('user_wallets').insert({
            id: newRow.id,
            user_id: uid,
            label: newRow.label,
            wallet_type: newRow.wallet_type,
            address: newRow.address,
          });
        } catch {
          // non-fatal
        }
      }
      // Auto-sync the newly added wallet immediately in the background
      void syncWalletsReadOnly(next).then(async (synced) => {
        if (!mountedRef.current) return;
        setUserWallets(synced);
        writeLocal(storageKey(uid, 'user_wallets'), synced);
        const liveDefiW = synced.find(
          (w) =>
            w.wallet_type === 'DEFI_SAVER_ARBITRUM' &&
            snapDefi(w) &&
            (snapDefi(w)!.collateralWbtc > 0 ||
              snapDefi(w)!.debtUsdc > 0),
        );
        const liveDefi = liveDefiW ? snapDefi(liveDefiW) : undefined;
        if (liveDefi) {
          await persistSystemState({
            ...systemStateRef.current,
            defi_collateral_wbtc: Number(liveDefi.collateralWbtc.toFixed(8)),
            defi_initial_collateral_wbtc:
              systemStateRef.current.defi_initial_collateral_wbtc > 0
                ? systemStateRef.current.defi_initial_collateral_wbtc
                : Number(liveDefi.collateralWbtc.toFixed(8)),
            defi_debt_usdc: Number(liveDefi.debtUsdc.toFixed(2)),
            updated_at: new Date().toISOString(),
          });
        }
      });
      return { ok: true, errorSk: null, wallet: newRow };
    },
    [userWallets, uid, isSupabaseAuthed, persistSystemState],
  );

  const deleteUserWallet = useCallback(
    async (walletId: string) => {
      const next = userWallets.filter((w) => w.id !== walletId);
      setUserWallets(next);
      writeLocal(storageKey(uid, 'user_wallets'), next);
      if (isSupabaseAuthed) {
        try {
          await db.from('user_wallets').delete().eq('id', walletId).eq('user_id', uid);
        } catch {
          // non-fatal
        }
      }
    },
    [userWallets, uid, isSupabaseAuthed],
  );

  const syncWalletsNow = useCallback(
    async (overrideWallets?: UserWalletRow[]) => {
      const target = overrideWallets ?? userWallets;
      if (target.length === 0) return [];
      setSyncingWallets(true);
      try {
        const synced = await syncWalletsReadOnly(target);
        if (!mountedRef.current) return synced;
        setUserWallets(synced);
        writeLocal(storageKey(uid, 'user_wallets'), synced);
        const liveDefiW = synced.find(
          (w) =>
            w.wallet_type === 'DEFI_SAVER_ARBITRUM' &&
            snapDefi(w) &&
            (snapDefi(w)!.collateralWbtc > 0 ||
              snapDefi(w)!.debtUsdc > 0),
        );
        const liveDefi = liveDefiW ? snapDefi(liveDefiW) : undefined;
        if (liveDefi) {
          await persistSystemState({
            ...systemStateRef.current,
            defi_collateral_wbtc: Number(liveDefi.collateralWbtc.toFixed(8)),
            defi_initial_collateral_wbtc:
              systemStateRef.current.defi_initial_collateral_wbtc > 0
                ? systemStateRef.current.defi_initial_collateral_wbtc
                : Number(liveDefi.collateralWbtc.toFixed(8)),
            defi_debt_usdc: Number(liveDefi.debtUsdc.toFixed(2)),
            updated_at: new Date().toISOString(),
          });
        }
        return synced;
      } finally {
        if (mountedRef.current) setSyncingWallets(false);
      }
    },
    [userWallets, uid, persistSystemState],
  );

  const applyLiveDefiSaverData = useCallback(async () => {
    const live = walletDrift.latestDefiSaver;
    if (!live) return false;
    await updateSystemState({
      defi_collateral_wbtc: Number(live.collateralWbtc.toFixed(8)),
      defi_initial_collateral_wbtc:
        systemState.defi_initial_collateral_wbtc > 0
          ? systemState.defi_initial_collateral_wbtc
          : Number(live.collateralWbtc.toFixed(8)),
      defi_debt_usdc: Number(live.debtUsdc.toFixed(2)),
    });
    return true;
  }, [walletDrift.latestDefiSaver, systemState.defi_initial_collateral_wbtc, updateSystemState]);

  const reconcileDriftItem = useCallback(
    async (item: PortfolioDriftItem) => {
      if (item.symbol === 'BTC') {
        const nextCold = Number(Math.max(0, systemState.cold_storage_btc + item.diffQty).toFixed(8));
        await updateSystemState({ cold_storage_btc: nextCold });
        return;
      }
      const nextInitial = {
        ...(systemState.initial_balances ?? {}),
        [item.symbol]: Number(
          Math.max(0, (systemState.initial_balances?.[item.symbol] ?? 0) + item.diffQty).toFixed(8),
        ),
      };
      await updateSystemState({ initial_balances: nextInitial });
    },
    [systemState.cold_storage_btc, systemState.initial_balances, updateSystemState],
  );

  const refreshVaultSecrets = useCallback(async () => {
    const status = await fetchVaultSecretsStatus();
    if (mountedRef.current) setVaultSecrets(status);
    return status;
  }, []);

  const saveVaultSecretsNow = useCallback(async (payload: UpsertSecretsPayload) => {
    setSavingSecrets(true);
    setSecretsStatusMsg(null);
    try {
      const res = await saveVaultSecrets(payload);
      if (mountedRef.current) {
        if (res.ok) setVaultSecrets(res.status);
        setSecretsStatusMsg(res.messageSk);
      }
      return res;
    } finally {
      if (mountedRef.current) setSavingSecrets(false);
    }
  }, []);

  const deleteVaultSecretNow = useCallback(
    async (
      key:
        | 'AI_OPENROUTER_API_KEY'
        | 'AI_GROQ_API_KEY'
        | 'AI_GEMINI_API_KEY'
        | 'TELEGRAM_BOT_TOKEN'
        | 'TELEGRAM_CHAT_ID'
        | 'HYPERLIQUID_AGENT_ADDRESS'
        | 'HYPERLIQUID_AGENT_KEY',
    ) => {
      setSavingSecrets(true);
      try {
        const res = await deleteVaultSecret(key);
        if (mountedRef.current) {
          if (res.ok) setVaultSecrets(res.status);
          setSecretsStatusMsg(res.messageSk);
        }
        return res;
      } finally {
        if (mountedRef.current) setSavingSecrets(false);
      }
    },
    [],
  );

  const refreshNewsRadar = useCallback(async () => {
    setLoadingNewsRadar(true);
    try {
      const fresh = await fetchLiveNewsRadar();
      if (mountedRef.current) {
        setNewsRadar(fresh);
        if (fresh.items.length > 0) writeLocal(storageKey(uid, 'news_radar'), fresh);
      }
      return fresh;
    } finally {
      if (mountedRef.current) setLoadingNewsRadar(false);
    }
  }, [uid]);

  return {
    systemState,
    transactions,
    limitOrders,
    marketCache,
    protocolAlerts,
    sentinelSummary,
    aiBriefings,
    latestBriefing,
    briefingQuota,
    briefingUnconfigured,
    generatingBriefing,
    briefingError,
    telegramLogs,
    testingTelegram,
    telegramStatusMsg,
    activeDcaSymbols,
    expiredOpenLimitsCount,
    benchmarkTimeSeries,
    netWorthVsInvestedSeries,
    userWallets,
    syncingWallets,
    walletDrift,
    discoveredWalletTokens,
    updateDiscoveredAvgPrice,
    vaultSecrets,
    savingSecrets,
    secretsStatusMsg,
    newsRadar,
    loadingNewsRadar,
    weeklyBudgetUsd,
    updateWeeklyBudgetUsd,
    loadingInitial,
    syncingMarket,
    syncingSentinel,
    syncError,
    isStale,
    cloudMode,
    cycle,
    capitulation,
    leverage,
    scoring,
    execution,
    portfolio,
    vault,
    syncMarket,
    runSentinelNow,
    testTelegramNow,
    generateBriefingNow,
    toggleActiveDcaSymbol,
    updateSystemState,
    saveBrakeToReserve,
    recordMarketBuy,
    recordManualHoldingEntry,
    importPortfolioTransactions,
    recordAaveBoost,
    recordAaveRepay,
    recordStakingYield,
    createLimitOrder,
    fillLimitOrder,
    expireLimitOrderAndRefund,
    updateTransaction,
    deleteTransaction,
    recordRotation,
    confirmColdStorageMove,
    recordVaultDripOut,
    recordVaultBridge,
    recordVaultDripIn,
    addUserWallet,
    deleteUserWallet,
    syncWalletsNow,
    applyLiveDefiSaverData,
    reconcileDriftItem,
    refreshVaultSecrets,
    saveVaultSecretsNow,
    deleteVaultSecretNow,
    refreshNewsRadar,
    // Phase 1
    btcOnly,
    setBtcOnly,
    capsPct,
    mnav,
    carryUsd,
    realizedProfits,
    leveragePositions,
    updateLeveragePosition,
    markLimitUnfilled,
    recordLeverageCommand,
    recordUnwindStep,
    recordBatchTransfer,
    appendJournalEvent,
  };
}
