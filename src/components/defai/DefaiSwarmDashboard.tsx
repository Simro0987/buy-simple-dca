import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Coins,
  Filter,
  OctagonAlert,
  Play,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Vault,
  Zap,
} from 'lucide-react';
import {
  BRIDGE_MIN_USD,
  BTC_COLD_SWEEP_MIN_USD,
  HL_WITHDRAW_ALERT_USD,
  MAX_SLIPPAGE_PCT,
  NO_SELL_LOCK_S_BTC_THRESHOLD,
  SWAP_MIN_USD,
  type DefaiAgentKey,
  type DefaiAgentLogEntry,
  type DefaiVaultConfig,
} from '@/defai/thresholds';
import {
  executeDefaiShadowCycle,
  loadLocalDefaiConfig,
  loadLocalDefaiLogs,
  loadRemoteDefaiConfig,
  persistDefaiVaultConfig,
} from '@/defai/defaiService';
import type { SwarmCycleResult, SwarmRoutedOrder } from '@/defai/swarmOrchestrator';
import { AgentConnectionHub } from '@/components/defai/AgentConnectionHub';
import { formatDateSk, formatUsd } from '@/components/advisor/formatters';
import { formatStrictAdvisorNetwork } from '@/components/advisor/TerminalPrimitives';
import type { CycleEvaluationResult } from '@/lib/cycleEngine';
import type { ExecutionPlanResult } from '@/lib/executionEngine';
import type { SentinelSummary } from '@/lib/sentinelEngine';
import type { MarketCache, SystemState } from '@/lib/advisorAssets';
import type { UserWalletRow, WalletType } from '@/lib/walletSync';
import {
  DEFAULT_VAULT_SECRETS_STATUS,
  type DeletableSecretKey,
  type UpsertSecretsPayload,
  type VaultSecretsStatus,
} from '@/lib/aiProviderConfig';

interface Props {
  userId: string | null;
  isSupabaseAuthed: boolean;
  systemState: SystemState;
  marketCache: MarketCache | null;
  cycle: CycleEvaluationResult;
  execution: ExecutionPlanResult;
  sentinelSummary: SentinelSummary;
  macroShieldActive: boolean;
  weeklyBudgetUsd: number;
  userWallets: UserWalletRow[];
  syncingWallets?: boolean;
  onAddWallet?: (input: {
    label: string;
    walletType: WalletType;
    address: string;
  }) => Promise<{ ok: boolean; errorSk: string | null; wallet?: UserWalletRow }>;
  onDeleteWallet?: (walletId: string) => Promise<void>;
  onSyncWalletsNow?: () => Promise<unknown>;
  vaultSecrets?: VaultSecretsStatus;
  savingSecrets?: boolean;
  secretsStatusMsg?: string | null;
  onSaveVaultSecrets?: (
    payload: UpsertSecretsPayload,
  ) => Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }>;
  onDeleteVaultSecret?: (
    key: DeletableSecretKey,
  ) => Promise<{ ok: boolean; status: VaultSecretsStatus; messageSk: string }>;
  testingTelegram?: boolean;
  onTestTelegramNow?: () => Promise<unknown>;
  onNotify?: (tone: 'success' | 'warning' | 'error', message: string) => void;
}

type LogFilter = 'ALL' | DefaiAgentKey | 'BLOCKED_OR_HALTED';

export function DefaiSwarmDashboard({
  userId,
  isSupabaseAuthed,
  systemState,
  marketCache,
  cycle,
  execution,
  sentinelSummary,
  macroShieldActive,
  weeklyBudgetUsd,
  userWallets,
  syncingWallets = false,
  onAddWallet,
  onDeleteWallet,
  onSyncWalletsNow,
  vaultSecrets = DEFAULT_VAULT_SECRETS_STATUS,
  savingSecrets = false,
  secretsStatusMsg = null,
  onSaveVaultSecrets,
  onDeleteVaultSecret,
  testingTelegram = false,
  onTestTelegramNow,
  onNotify,
}: Props) {
  const whitelistedAddresses = useMemo(
    () => userWallets.map((w) => w.address).filter(Boolean),
    [userWallets],
  );

  const [config, setConfig] = useState<DefaiVaultConfig>(() =>
    loadLocalDefaiConfig(whitelistedAddresses),
  );
  const [logs, setLogs] = useState<DefaiAgentLogEntry[]>(() => loadLocalDefaiLogs());
  const [lastRun, setLastRun] = useState<SwarmCycleResult | null>(null);
  const [running, setRunning] = useState(false);
  const [togglingKillSwitch, setTogglingKillSwitch] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');

  useEffect(() => {
    let cancelled = false;
    void loadRemoteDefaiConfig(userId, isSupabaseAuthed, whitelistedAddresses).then((loaded) => {
      if (!cancelled) setConfig(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, isSupabaseAuthed, whitelistedAddresses]);

  const handleSaveHubVaultConfig = async (nextConfig: DefaiVaultConfig) => {
    const mergedWhitelist = Array.from(
      new Set([...nextConfig.whitelisted_destinations, ...whitelistedAddresses].filter(Boolean)),
    );
    const saved = await persistDefaiVaultConfig(userId, isSupabaseAuthed, {
      ...nextConfig,
      whitelisted_destinations: mergedWhitelist,
    });
    setConfig(saved);
    return saved;
  };

  const defiSaverWallet = useMemo(
    () => userWallets.find((w) => w.wallet_type === 'DEFI_SAVER_ARBITRUM')?.address ?? null,
    [userWallets],
  );

  const routedOrders = useMemo<SwarmRoutedOrder[]>(() => {
    return execution.orders.map((order) => ({
      symbol: order.asset.symbol,
      network: formatStrictAdvisorNetwork(order.redirectedToSusds ? 'ARBITRUM' : order.asset.network),
      marketUsd: order.marketUsd,
      limitUsd: order.limitUsd,
      oraclePriceUsd: order.spotPriceUsd,
    }));
  }, [execution.orders]);

  // Derived preview numbers for Pokladník before/after first run
  const previewEffectiveBudget = Math.min(Math.max(0, weeklyBudgetUsd), config.daily_spend_cap_usdc);
  const previewSolanaBridgeQueue =
    lastRun?.pokladnik.solanaBridgeQueueUsd ??
    Number((systemState.pending_solana_bridge_usd + previewEffectiveBudget * 0.25).toFixed(2));
  const previewBridgePct = Math.min(100, (previewSolanaBridgeQueue / BRIDGE_MIN_USD) * 100);
  const previewBridgeReady = previewSolanaBridgeQueue >= BRIDGE_MIN_USD;

  const marketUpdatedAtIso = marketCache?.updated_at ?? null;
  const marketAgeHours = marketUpdatedAtIso
    ? Math.max(0, (Date.now() - new Date(marketUpdatedAtIso).getTime()) / 3600000)
    : null;
  const isMarketFresh = marketAgeHours !== null && marketAgeHours <= 6;
  const sentinelCritical = sentinelSummary.overallSeverity === 'CRITICAL';
  const noSellLockActive = cycle.noSellLock || cycle.sBtc < NO_SELL_LOCK_S_BTC_THRESHOLD;

  const filteredLogs = useMemo(() => {
    if (logFilter === 'ALL') return logs;
    if (logFilter === 'BLOCKED_OR_HALTED') {
      return logs.filter((l) => l.status === 'BLOCKED' || l.status === 'HALTED');
    }
    return logs.filter((l) => l.agent_key === logFilter);
  }, [logs, logFilter]);

  const handleToggleKillSwitch = async () => {
    setTogglingKillSwitch(true);
    try {
      const nextActive = !config.kill_switch_active;
      const updated = await persistDefaiVaultConfig(userId, isSupabaseAuthed, {
        ...config,
        kill_switch_active: nextActive,
        whitelisted_destinations: whitelistedAddresses,
      });
      setConfig(updated);

      if (nextActive) {
        const haltedRun = await executeDefaiShadowCycle({
          userId,
          isSupabaseAuthed,
          config: updated,
          weeklyBudgetUsd,
          sBtc: cycle.sBtc,
          noSellLock: noSellLockActive,
          sentinelCritical,
          macroShieldActive,
          marketUpdatedAtIso,
          pendingSolanaBridgeUsd: systemState.pending_solana_bridge_usd,
          pendingColdBtcUsd: systemState.pending_cold_storage_usd,
          btcPriceUsd: marketCache?.btc_price_usd ?? 0,
          defiSaverDestination: defiSaverWallet,
          routedOrders,
        });
        setLastRun(haltedRun);
        setLogs(loadLocalDefaiLogs());
        onNotify?.('warning', 'Globálny Kill-Switch aktivovaný — všetky 3 agenty boli okamžite zastavené.');
      } else {
        onNotify?.('success', 'Kill-Switch deaktivovaný — agenty sú pripravené v bezpečnom SHADOW MODE.');
      }
    } finally {
      setTogglingKillSwitch(false);
    }
  };

  const handleRunShadowCycle = async () => {
    setRunning(true);
    try {
      const result = await executeDefaiShadowCycle({
        userId,
        isSupabaseAuthed,
        config: {
          ...config,
          whitelisted_destinations: whitelistedAddresses,
        },
        weeklyBudgetUsd,
        sBtc: cycle.sBtc,
        noSellLock: noSellLockActive,
        sentinelCritical,
        macroShieldActive,
        marketUpdatedAtIso,
        pendingSolanaBridgeUsd: systemState.pending_solana_bridge_usd,
        pendingColdBtcUsd: systemState.pending_cold_storage_usd,
        btcPriceUsd: marketCache?.btc_price_usd ?? 0,
        defiSaverDestination: defiSaverWallet,
        routedOrders,
      });
      setLastRun(result);
      setLogs(loadLocalDefaiLogs());
      if (result.halted) {
        onNotify?.('warning', 'Simulácia zastavená Globálnym Kill-Switchom (HALTED_BY_KILL_SWITCH).');
      } else {
        onNotify?.(
          'success',
          `Shadow-Mode simulácia dokončená (${result.exekutor.acceptedQuotes.length} kotácií, 0 reálnych transakcií).`,
        );
      }
    } finally {
      setRunning(false);
    }
  };

  const statusBadgeClass = (status: DefaiAgentLogEntry['status']) => {
    if (status === 'SIMULATED') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    if (status === 'ALERT') return 'bg-amber-500/18 text-amber-300 border-amber-500/35';
    if (status === 'HALTED') return 'bg-rose-500/18 text-rose-300 border-rose-500/40';
    return 'bg-sky-500/14 text-sky-300 border-sky-500/30';
  };

  return (
    <div data-testid="defai-swarm-dashboard" className="space-y-4">
      {/* 1. TOP SAFETY BANNER: SHADOW MODE LOCK + GLOBAL KILL-SWITCH + PRIMARY CTA */}
      <section className="obsidian-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                data-testid="shadow-mode-badge"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-semibold"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                SHADOW MODE (Simulácia bez reálnych peňazí)
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-[10px] text-zinc-300">
                Arbitrum One · Solana · Trade-Only HL
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-semibold text-white tracking-tight flex items-center gap-2">
              <Bot className="w-5 h-5 text-emerald-400 shrink-0" />
              3-Agentový Non-Custodial Execution Swarm
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Oddelenie právomocí (Pokladník → Exekútor → Zberač ziskov) bez ukladania master privátnych kľúčov.
              Agenty sťahujú živé CoW Swap a Jupiter kotácie, vyhodnocujú všetky ochrany a nikdy neposielajú reálne on-chain transakcie.
            </p>
          </div>

          {/* Global Kill-Switch Toggle */}
          <button
            type="button"
            disabled={togglingKillSwitch}
            onClick={() => void handleToggleKillSwitch()}
            data-testid="defai-kill-switch-btn"
            className={`shrink-0 inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition ${
              config.kill_switch_active
                ? 'bg-rose-500/20 border-rose-400/55 text-rose-200 shadow-[0_0_20px_-6px_rgba(244,63,94,0.65)]'
                : 'bg-rose-500/[0.08] hover:bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            <OctagonAlert className="w-4 h-4 shrink-0" />
            <span>
              {config.kill_switch_active
                ? 'KILL-SWITCH AKTÍVNY (Obnoviť)'
                : 'Núdzové zastavenie všetkých agentov'}
            </span>
          </button>
        </div>

        {config.kill_switch_active && (
          <div
            data-testid="kill-switch-active-banner"
            className="rounded-xl bg-rose-500/14 border border-rose-500/35 p-3 flex items-start gap-2.5 text-xs text-rose-100"
          >
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-200">HALTED_BY_KILL_SWITCH — Všetky 3 agenty zastavené</p>
              <p className="text-[11px] text-rose-200/80 mt-0.5">
                Globálny bezpečnostný vypínač je aktívny. Kým ho nedeaktivuješ, žiaden agent nespustí ani simuláciu.
              </p>
            </div>
          </div>
        )}

        {/* Primary Action CTA + Threshold Strip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRunShadowCycle()}
            data-testid="defai-run-shadow-btn"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#050811] text-xs font-semibold transition shadow-[0_10px_28px_-10px_rgba(16,185,129,0.7)] disabled:opacity-50"
          >
            {running ? (
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Play className="w-4 h-4 shrink-0" />
            )}
            <span>{running ? 'Spúšťam Shadow-Mode simuláciu…' : 'Spustiť Shadow-Mode simuláciu'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] data-value text-zinc-300">
            <span className="px-2 py-1 rounded-lg bg-[#111620] border border-white/[0.07]">
              Swap ≥ ${SWAP_MIN_USD}
            </span>
            <span className="px-2 py-1 rounded-lg bg-[#111620] border border-white/[0.07]">
              Bridge ≥ ${BRIDGE_MIN_USD}
            </span>
            <span className="px-2 py-1 rounded-lg bg-[#111620] border border-white/[0.07]">
              HL Alert ≥ ${HL_WITHDRAW_ALERT_USD}
            </span>
            <span className="px-2 py-1 rounded-lg bg-[#111620] border border-white/[0.07]">
              Cold BTC ≥ ${BTC_COLD_SWEEP_MIN_USD}
            </span>
          </div>
        </div>
      </section>

      {/* 1.5 VISIBLE WALLET & API CONNECTION HUB DIRECTLY INSIDE AI AGENTI */}
      {onAddWallet && onDeleteWallet && onSyncWalletsNow && onSaveVaultSecrets && onDeleteVaultSecret && (
        <AgentConnectionHub
          userWallets={userWallets}
          syncingWallets={syncingWallets}
          onAddWallet={onAddWallet}
          onDeleteWallet={onDeleteWallet}
          onSyncWalletsNow={onSyncWalletsNow}
          vaultSecrets={vaultSecrets}
          savingSecrets={savingSecrets}
          secretsStatusMsg={secretsStatusMsg}
          onSaveVaultSecrets={onSaveVaultSecrets}
          onDeleteVaultSecret={onDeleteVaultSecret}
          testingTelegram={testingTelegram}
          onTestTelegramNow={onTestTelegramNow}
          vaultConfig={config}
          onSaveVaultConfig={handleSaveHubVaultConfig}
          onNotify={onNotify}
        />
      )}

      {/* 2. THREE DEDICATED AGENT BENTO CARDS (1 col on 390px -> 3 cols on 1280px) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* AGENT 1: POKLADNÍK (CAPITAL ROUTER) */}
        <article
          data-testid="agent-card-pokladnik"
          className="obsidian-card p-4 sm:p-5 flex flex-col justify-between gap-3.5"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
                  <Coins className="w-4 h-4 text-sky-400" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white">Pokladník (Capital Router)</h3>
                  <p className="text-[10px] text-zinc-400">Arbitrum One Hub · ZeroDev Session Key</p>
                </div>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                  config.kill_switch_active
                    ? 'bg-rose-500/18 text-rose-300 border-rose-500/35'
                    : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {config.kill_switch_active ? 'ZASTAVENÝ' : 'SHADOW'}
              </span>
            </div>

            {/* Weekly USDC Buckets */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">ARB DEX</p>
                <p className="text-xs font-semibold text-white data-value mt-0.5">
                  {formatUsd(
                    lastRun?.pokladnik.arbDexBucketUsd ?? Number((previewEffectiveBudget * 0.5).toFixed(2)),
                    0,
                  )}
                </p>
              </div>
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">Aave WBTC</p>
                <p className="text-xs font-semibold text-sky-300 data-value mt-0.5">
                  {formatUsd(
                    lastRun?.pokladnik.defiSaverWbtcBucketUsd ??
                      Number((previewEffectiveBudget * 0.25).toFixed(2)),
                    0,
                  )}
                </p>
              </div>
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">Solana</p>
                <p className="text-xs font-semibold text-purple-300 data-value mt-0.5">
                  {formatUsd(
                    lastRun?.pokladnik.solanaBridgeAdditionUsd ??
                      Number((previewEffectiveBudget * 0.25).toFixed(2)),
                    0,
                  )}
                </p>
              </div>
            </div>

            {/* $150 Solana Bridge Queue */}
            <div className="obsidian-tile p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400 inline-flex items-center gap-1">
                  <Repeat className="w-3 h-3 text-purple-400" />
                  Solana Bridge fronta
                </span>
                <span className="font-semibold text-white data-value">
                  {formatUsd(previewSolanaBridgeQueue, 2)} / ${BRIDGE_MIN_USD}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#080C17] overflow-hidden border border-white/[0.06]">
                <div
                  className={`h-full rounded-full ${previewBridgeReady ? 'bg-purple-400' : 'bg-sky-400'}`}
                  style={{ width: `${previewBridgePct}%` }}
                />
              </div>
              <p className="text-[10px] text-zinc-500">
                {previewBridgeReady
                  ? 'Pripravený Jumper / deBridge / CCTP bridge na Solanu.'
                  : `Čaká na dosiahnutie prahu $${BRIDGE_MIN_USD} pre nízko-poplatkový bridge.`}
              </p>
            </div>
          </div>

          <div className="pt-2 border-t border-white/[0.06] space-y-1 text-[10px] text-zinc-400">
            <div className="flex items-center justify-between">
              <span>Denný strop (DAILY_SPEND_CAP_USDC)</span>
              <span className="text-zinc-200 font-semibold data-value">
                ${config.daily_spend_cap_usdc} USDC
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>DeFi Saver hybrid</span>
              <span className="text-sky-300">Auto-Repay 175%→210% · Boost 400%→350%</span>
            </div>
          </div>
        </article>

        {/* AGENT 2: EXEKÚTOR (COW SWAP & JUPITER) */}
        <article
          data-testid="agent-card-exekutor"
          className="obsidian-card p-4 sm:p-5 flex flex-col justify-between gap-3.5"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4 text-emerald-400" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white">Exekútor (CoW Swap &amp; Jupiter)</h3>
                  <p className="text-[10px] text-zinc-400">Market &amp; 7D Limit · Max slippage {MAX_SLIPPAGE_PCT} %</p>
                </div>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                  config.kill_switch_active
                    ? 'bg-rose-500/18 text-rose-300 border-rose-500/35'
                    : sentinelCritical
                      ? 'bg-rose-500/18 text-rose-300 border-rose-500/35'
                      : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
                }`}
              >
                {config.kill_switch_active ? 'ZASTAVENÝ' : sentinelCritical ? 'BLOKOVANÝ' : 'SHADOW'}
              </span>
            </div>

            {/* Guard Pills */}
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  isMarketFresh
                    ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                Oracle: {isMarketFresh ? 'OK (≤ 6h)' : 'Čaká na sync'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  sentinelCritical
                    ? 'bg-rose-500/18 text-rose-300 border-rose-500/35'
                    : 'bg-emerald-500/12 text-emerald-300 border-emerald-500/28'
                }`}
              >
                Sentinel: {sentinelCritical ? 'CRITICAL' : 'OK'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  macroShieldActive
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    : 'bg-white/[0.05] text-zinc-300 border-white/[0.08]'
                }`}
              >
                Páka: {macroShieldActive ? '0,5× (Makro Shield)' : '1,0×'}
              </span>
            </div>

            {/* Simulated Quotes List */}
            <div className="obsidian-tile p-3 space-y-2">
              <p className="text-[11px] font-medium text-zinc-300">
                Simulované kotácie (CoW Swap / Jupiter)
              </p>
              {lastRun && lastRun.exekutor.acceptedQuotes.length > 0 ? (
                <div className="space-y-1.5">
                  {lastRun.exekutor.acceptedQuotes.map((q, idx) => (
                    <div
                      key={`${q.venue}-${q.symbol}-${idx}`}
                      className="flex items-center justify-between gap-2 text-[11px] border-t border-white/[0.05] pt-1.5 first:border-t-0 first:pt-0"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-white">{q.symbol}</span>{' '}
                        <span className="text-zinc-400">
                          ({q.venue === 'COW_SWAP' ? 'CoW' : 'Jupiter'} · {q.orderKind})
                        </span>
                      </div>
                      <div className="text-right shrink-0 data-value">
                        <span className="text-zinc-200">{formatUsd(q.sellUsd, 0)}</span>{' '}
                        <span
                          className={
                            q.slippagePct !== null && q.slippagePct > MAX_SLIPPAGE_PCT
                              ? 'text-rose-300'
                              : 'text-emerald-400'
                          }
                        >
                          {q.slippagePct !== null ? `${q.slippagePct.toFixed(2)}%` : 'API limit'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500 leading-snug">
                  Klikni na „Spustiť Shadow-Mode simuláciu“ pre načítanie živých CoW Swap (Arbitrum One) a Jupiter (Solana) kotácií bez míňania peňazí.
                </p>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-white/[0.06] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
            <span>Hyperliquid Testnet (Trade-Only)</span>
            <span className="text-zinc-300">Len Shadow Mode</span>
          </div>
        </article>

        {/* AGENT 3: ZBERAČ ZISKOV (TREZOR & COLD STORAGE) */}
        <article
          data-testid="agent-card-zberac"
          className="obsidian-card p-4 sm:p-5 flex flex-col justify-between gap-3.5"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center shrink-0">
                  <Vault className="w-4 h-4 text-purple-300" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white">Zberač ziskov (Trezor &amp; Cold)</h3>
                  <p className="text-[10px] text-zinc-400">SKIM &amp; LOCK · Ochrana BTC pozície</p>
                </div>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                  config.kill_switch_active
                    ? 'bg-rose-500/18 text-rose-300 border-rose-500/35'
                    : noSellLockActive
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                }`}
              >
                {config.kill_switch_active ? 'ZASTAVENÝ' : noSellLockActive ? 'ŠTÍT HODL' : 'SHADOW'}
              </span>
            </div>

            {/* Calm Protective NO_SELL_LOCK Shield */}
            {noSellLockActive ? (
              <div
                data-testid="agent3-no-sell-lock-shield"
                className="bg-emerald-500/[0.08] border border-emerald-500/25 rounded-xl p-3 flex items-start gap-2 text-xs text-emerald-100"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-emerald-200">
                    NO_SELL_LOCK aktívny (S_BTC {cycle.sBtc.toFixed(1)} &lt; {NO_SELL_LOCK_S_BTC_THRESHOLD})
                  </p>
                  <p className="text-[11px] text-emerald-200/80 leading-snug">
                    Akýkoľvek predaj alebo odliv BTC je fyzicky blokovaný (BLOCKED_BY_NO_SELL_LOCK).
                  </p>
                </div>
              </div>
            ) : (
              <div className="obsidian-tile p-3 text-xs text-zinc-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>S_BTC {cycle.sBtc.toFixed(1)} ≥ {NO_SELL_LOCK_S_BTC_THRESHOLD} — zber ziskov povolený v Shadow Mode.</span>
              </div>
            )}

            {/* Threshold Summary Grid */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">ARB Swap</p>
                <p className="text-xs font-semibold text-white data-value mt-0.5">≥ ${SWAP_MIN_USD}</p>
              </div>
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">Bridge / HL</p>
                <p className="text-xs font-semibold text-purple-300 data-value mt-0.5">≥ ${BRIDGE_MIN_USD}</p>
              </div>
              <div className="obsidian-tile p-2">
                <p className="text-[10px] text-zinc-400">Cold BTC</p>
                <p className="text-xs font-semibold text-amber-300 data-value mt-0.5">≥ ${BTC_COLD_SWEEP_MIN_USD}</p>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-white/[0.06] text-[10px] text-zinc-400 flex items-center justify-between gap-2">
            <span>Čaká na Cold Storage presun</span>
            <span className="text-zinc-200 font-semibold data-value">
              {formatUsd(systemState.pending_cold_storage_usd, 0)} / ${BTC_COLD_SWEEP_MIN_USD}
            </span>
          </div>
        </article>
      </div>

      {/* 3. LIVE AUDIT LOG (DENNÍK ROZHODNUTÍ AGENTOV) */}
      <section data-testid="defai-audit-log" className="obsidian-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400 shrink-0" />
            <h3 className="text-sm font-semibold text-white">Denník rozhodnutí agentov</h3>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-400 data-value">
              {filteredLogs.length} záznamov
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" data-testid="defai-log-filters">
            <Filter className="w-3.5 h-3.5 text-zinc-500 mr-0.5" />
            {(
              [
                { id: 'ALL', label: 'Všetky' },
                { id: 'pokladnik', label: 'Pokladník' },
                { id: 'exekutor', label: 'Exekútor' },
                { id: 'zberac_ziskov', label: 'Zberač ziskov' },
                { id: 'BLOCKED_OR_HALTED', label: 'Blokované' },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setLogFilter(pill.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                  logFilter === pill.id
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-white/[0.04] text-zinc-400 border-white/[0.07] hover:text-zinc-200'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="obsidian-tile p-4 text-xs text-zinc-400 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Zatiaľ žiadne záznamy. Klikni na „Spustiť Shadow-Mode simuláciu“ pre okamžitý audit všetkých 3 agentov.
            </span>
          </div>
        ) : (
          <div className="space-y-2 max-h-[360px] overflow-y-auto pr-0.5">
            {filteredLogs.slice(0, 18).map((entry) => (
              <div
                key={entry.id}
                data-testid="defai-audit-log-row"
                className="obsidian-tile p-3 flex flex-col gap-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-white">{entry.agent_name_sk}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadgeClass(entry.status)}`}
                    >
                      {entry.status_sk}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400 bg-white/[0.04] px-1.5 py-0.5 rounded">
                      {entry.verdict_code}
                    </span>
                  </div>
                  <span className="text-[10px] text-zinc-500 data-value">
                    {formatDateSk(entry.created_at)}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-snug">{entry.reason_sk}</p>
              </div>
            ))}
          </div>
        )}

        <div className="pt-2 border-t border-white/[0.06] flex items-center gap-2 text-[10px] text-zinc-500">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            Bezpečnostná garancia: Predvolený režim je SHADOW_MODE. Žiadne master privátne kľúče ani seed frázy sa nikdy neukladajú.
          </span>
        </div>
      </section>
    </div>
  );
}
