import { supabase } from '@/integrations/supabase/client';
import {
  buildDefaultDefaiVaultConfig,
  type DefaiAgentLogEntry,
  type DefaiVaultConfig,
} from '@/defai/thresholds';
import { validatePublicWalletAddress } from '@/lib/walletSync';
import {
  fetchCowSwapArbitrumQuote,
  fetchJupiterSolanaQuote,
  readLocalHyperliquidMarketBrief,
  type LiveExecutionQuote,
} from '@/defai/quoteAdapters';
import {
  runDefaiShadowSwarm,
  type SwarmCycleResult,
  type SwarmRoutedOrder,
} from '@/defai/swarmOrchestrator';

const CONFIG_STORAGE_KEY = 'defai_step14_vault_config_v1';
const LOGS_STORAGE_KEY = 'defai_step14_agent_logs_v1';

export function loadLocalDefaiConfig(whitelisted: string[] = []): DefaiVaultConfig {
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return buildDefaultDefaiVaultConfig(whitelisted);
    const parsed = JSON.parse(raw) as Partial<DefaiVaultConfig>;
    return {
      ...buildDefaultDefaiVaultConfig(whitelisted),
      ...parsed,
      execution_mode: 'SHADOW_MODE', // Hard safety lock default
    };
  } catch {
    return buildDefaultDefaiVaultConfig(whitelisted);
  }
}

/**
 * Validates a read-only whitelisted Cold Storage destination address (BTC L1, EVM 0x, or Solana).
 * Strictly rejects 64-hex private keys and 12/24-word seed phrases.
 */
export function validateWhitelistedColdAddress(raw: string): {
  valid: boolean;
  normalized: string;
  errorSk: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: true, normalized: '', errorSk: null };
  }
  const evmCheck = validatePublicWalletAddress('ARBITRUM_EOA', trimmed);
  if (evmCheck.rejectedReason === 'PRIVATE_KEY' || evmCheck.rejectedReason === 'SEED_PHRASE') {
    return { valid: false, normalized: '', errorSk: evmCheck.errorSk };
  }
  if (evmCheck.valid) {
    return { valid: true, normalized: evmCheck.normalizedAddress, errorSk: null };
  }
  const btcCheck = validatePublicWalletAddress('BTC_ADDRESS', trimmed);
  if (btcCheck.valid) {
    return { valid: true, normalized: btcCheck.normalizedAddress, errorSk: null };
  }
  const solCheck = validatePublicWalletAddress('SOLANA', trimmed);
  if (solCheck.valid) {
    return { valid: true, normalized: solCheck.normalizedAddress, errorSk: null };
  }
  return {
    valid: false,
    normalized: '',
    errorSk:
      'Zadaj platnú verejnú Cold Storage adresu (Bitcoin bc1…/1…/3…, EVM 0x… alebo Solana). Privátne kľúče a seed frázy sú blokované.',
  };
}

/**
 * Loads persisted `defai_vault_config` from Supabase when signed in, falling back to local storage.
 */
export async function loadRemoteDefaiConfig(
  userId: string | null,
  isSupabaseAuthed: boolean,
  whitelisted: string[] = [],
): Promise<DefaiVaultConfig> {
  const local = loadLocalDefaiConfig(whitelisted);
  if (!isSupabaseAuthed || !userId || userId.startsWith('safe-')) {
    return local;
  }
  try {
    const { data, error } = await (supabase as unknown as {
      from: (t: string) => {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            maybeSingle: () => Promise<{ data: Partial<DefaiVaultConfig> | null; error: unknown }>;
          };
        };
      };
    })
      .from('defai_vault_config')
      .select(
        'execution_mode,kill_switch_active,daily_spend_cap_usdc,max_drawdown_killswitch_bps,max_slippage_bps,swap_min_usd,bridge_min_usd,hl_withdraw_alert_usd,btc_cold_sweep_min_usd,whitelisted_destinations,updated_at',
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (!error && data) {
      const merged: DefaiVaultConfig = {
        ...local,
        ...data,
        daily_spend_cap_usdc: Number(data.daily_spend_cap_usdc ?? local.daily_spend_cap_usdc),
        whitelisted_destinations: Array.isArray(data.whitelisted_destinations)
          ? (data.whitelisted_destinations as string[])
          : local.whitelisted_destinations,
        execution_mode: 'SHADOW_MODE',
      };
      saveLocalDefaiConfig(merged);
      return merged;
    }
  } catch {
    // Keep local config
  }
  return local;
}

export function saveLocalDefaiConfig(cfg: DefaiVaultConfig): void {
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota
  }
}

export function loadLocalDefaiLogs(): DefaiAgentLogEntry[] {
  try {
    const raw = window.localStorage.getItem(LOGS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DefaiAgentLogEntry[]).slice(0, 60) : [];
  } catch {
    return [];
  }
}

export function saveLocalDefaiLogs(logs: DefaiAgentLogEntry[]): void {
  try {
    window.localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(logs.slice(0, 60)));
  } catch {
    // ignore quota
  }
}

/**
 * Persists Global Kill-Switch toggle to both Supabase (`defai_vault_config`) and local cache.
 */
export async function persistDefaiVaultConfig(
  userId: string | null,
  isSupabaseAuthed: boolean,
  config: DefaiVaultConfig,
): Promise<DefaiVaultConfig> {
  const next: DefaiVaultConfig = {
    ...config,
    execution_mode: 'SHADOW_MODE',
    updated_at: new Date().toISOString(),
  };
  saveLocalDefaiConfig(next);

  if (isSupabaseAuthed && userId && !userId.startsWith('safe-')) {
    try {
      await (supabase as unknown as {
        from: (t: string) => {
          upsert: (row: Record<string, unknown>, opts: { onConflict: string }) => Promise<unknown>;
        };
      })
        .from('defai_vault_config')
        .upsert(
          {
            user_id: userId,
            execution_mode: next.execution_mode,
            kill_switch_active: next.kill_switch_active,
            daily_spend_cap_usdc: next.daily_spend_cap_usdc,
            max_drawdown_killswitch_bps: next.max_drawdown_killswitch_bps,
            max_slippage_bps: next.max_slippage_bps,
            swap_min_usd: next.swap_min_usd,
            bridge_min_usd: next.bridge_min_usd,
            hl_withdraw_alert_usd: next.hl_withdraw_alert_usd,
            btc_cold_sweep_min_usd: next.btc_cold_sweep_min_usd,
            whitelisted_destinations: next.whitelisted_destinations,
            updated_at: next.updated_at,
          },
          { onConflict: 'user_id' },
        );
    } catch {
      // Local persistence already updated
    }
  }

  return next;
}

export interface ExecuteShadowCycleParams {
  userId: string | null;
  isSupabaseAuthed: boolean;
  config: DefaiVaultConfig;
  weeklyBudgetUsd: number;
  sBtc: number;
  noSellLock: boolean;
  sentinelCritical: boolean;
  macroShieldActive: boolean;
  marketUpdatedAtIso: string | null;
  pendingSolanaBridgeUsd: number;
  pendingColdBtcUsd: number;
  btcPriceUsd: number;
  defiSaverDestination?: string | null;
  routedOrders: SwarmRoutedOrder[];
  hyperliquidProfitUsd?: number;
  arbExcessProfitUsd?: number;
  solanaExcessProfitUsd?: number;
  sendTelegramSummary?: boolean;
}

/**
 * Executes a full 3-Agent SHADOW_MODE pass using live CoW Swap (Arbitrum One) & Jupiter (Solana) quotes.
 * Also syncs logs to `run-defai-shadow-cycle` Edge Function when authenticated with Supabase.
 */
export async function executeDefaiShadowCycle(
  params: ExecuteShadowCycleParams,
): Promise<SwarmCycleResult> {
  // Fetch live read-only CoW Swap & Jupiter quotes in parallel (5s timeout each, zero mock prices)
  const arbSample = params.routedOrders
    .filter((o) => o.network === 'Arbitrum One' && o.marketUsd + o.limitUsd > 0)
    .slice(0, 2);
  const solSample = params.routedOrders
    .filter((o) => o.network === 'Solana' && o.marketUsd + o.limitUsd > 0)
    .slice(0, 2);

  let liveQuotes: LiveExecutionQuote[] = [];
  if (!params.config.kill_switch_active) {
    const settled = await Promise.allSettled([
      ...arbSample.map((order) =>
        fetchCowSwapArbitrumQuote({
          symbol: order.symbol === 'BTC' ? 'WBTC' : order.symbol,
          sellUsd: Number((order.marketUsd || order.limitUsd).toFixed(2)),
          oraclePriceUsd: order.oraclePriceUsd,
          orderKind: order.marketUsd > 0 ? 'MARKET' : 'LIMIT_7D',
          fromAddress: params.defiSaverDestination ?? undefined,
        }),
      ),
      ...solSample.map((order) =>
        fetchJupiterSolanaQuote({
          symbol: order.symbol,
          sellUsd: Number((order.marketUsd || order.limitUsd).toFixed(2)),
          orderKind: order.marketUsd > 0 ? 'MARKET' : 'LIMIT_7D',
        }),
      ),
    ]);

    liveQuotes = settled
      .filter((r): r is PromiseFulfilledResult<LiveExecutionQuote> => r.status === 'fulfilled')
      .map((r) => r.value);
  }

  const result = runDefaiShadowSwarm({
    config: params.config,
    weeklyBudgetUsd: params.weeklyBudgetUsd,
    sBtc: params.sBtc,
    noSellLock: params.noSellLock,
    sentinelCritical: params.sentinelCritical,
    macroShieldActive: params.macroShieldActive,
    marketUpdatedAtIso: params.marketUpdatedAtIso,
    pendingSolanaBridgeUsd: params.pendingSolanaBridgeUsd,
    pendingColdBtcUsd: params.pendingColdBtcUsd,
    arbExcessProfitUsd: params.arbExcessProfitUsd ?? 0,
    solanaExcessProfitUsd: params.solanaExcessProfitUsd ?? 0,
    hyperliquidProfitUsd: params.hyperliquidProfitUsd ?? 0,
    defiSaverDestination: params.defiSaverDestination,
    routedOrders: params.routedOrders,
    liveQuotes,
    hyperliquidBrief: readLocalHyperliquidMarketBrief(),
  });

  // Best-effort remote Edge Function invocation when signed in via Supabase Auth
  if (params.isSupabaseAuthed && params.userId && !params.userId.startsWith('safe-')) {
    void supabase.functions
      .invoke('run-defai-shadow-cycle', {
        body: {
          weeklyBudgetUsd: params.weeklyBudgetUsd,
          sBtc: params.sBtc,
          noSellLock: params.noSellLock,
          sentinelCritical: params.sentinelCritical,
          macroShieldActive: params.macroShieldActive,
          marketUpdatedAt: params.marketUpdatedAtIso,
          pendingSolanaBridgeUsd: params.pendingSolanaBridgeUsd,
          pendingColdBtcUsd: params.pendingColdBtcUsd,
          btcPriceUsd: params.btcPriceUsd,
          defiSaverWallet: params.defiSaverDestination ?? '',
          killSwitchActive: params.config.kill_switch_active,
          dailySpendCapUsdc: params.config.daily_spend_cap_usdc,
          hyperliquidProfitUsd: params.hyperliquidProfitUsd ?? 0,
          arbProfitUsd: params.arbExcessProfitUsd ?? 0,
          sendTelegramSummary: Boolean(params.sendTelegramSummary),
        },
      })
      .catch(() => {});
  }

  const prevLogs = loadLocalDefaiLogs();
  saveLocalDefaiLogs([...result.logs, ...prevLogs]);
  return result;
}
