/**
 * DeFAI Step 1.4 — Optimized Low-Fee Batching Thresholds & Hard Safety Constants.
 * Strictly Arbitrum One & Solana (+ optional Hyperliquid Trade-Only API in isolated AI Agenti layer).
 */

export const SWAP_MIN_USD = 25;
export const BRIDGE_MIN_USD = 150;
export const HL_WITHDRAW_ALERT_USD = 150;
export const BTC_COLD_SWEEP_MIN_USD = 500;

export const MAX_SLIPPAGE_PCT = 0.5;
export const MAX_SLIPPAGE_BPS = 50;
export const MAX_DRAWDOWN_KILLSWITCH_BPS = 1000; // 10.0%
export const NO_SELL_LOCK_S_BTC_THRESHOLD = 45;
export const MARKET_STALENESS_MAX_HOURS = 6;
export const MACRO_SHIELD_LEVERAGE_MULTIPLIER = 0.5;

export type ExecutionMode = 'SHADOW_MODE' | 'LIVE_RESTRICTED';
export type DefaiAgentKey = 'pokladnik' | 'exekutor' | 'zberac_ziskov';
export type DefaiLogStatus = 'SIMULATED' | 'BLOCKED' | 'HALTED' | 'ALERT';

export interface DefaiVaultConfig {
  execution_mode: ExecutionMode;
  kill_switch_active: boolean;
  daily_spend_cap_usdc: number;
  max_drawdown_killswitch_bps: number;
  max_slippage_bps: number;
  swap_min_usd: number;
  bridge_min_usd: number;
  hl_withdraw_alert_usd: number;
  btc_cold_sweep_min_usd: number;
  whitelisted_destinations: string[];
  updated_at: string;
}

export interface DefaiAgentProfile {
  agent_key: DefaiAgentKey;
  display_name_sk: string;
  role_description_sk: string;
  execution_mode: ExecutionMode;
  enabled: boolean;
  scope_summary: string;
  last_run_at: string | null;
  last_status: DefaiLogStatus | null;
}

export interface DefaiAgentLogEntry {
  id: string;
  run_id: string;
  agent_key: DefaiAgentKey | 'system';
  agent_name_sk: string;
  execution_mode: ExecutionMode;
  status: DefaiLogStatus;
  status_sk: 'SIMULOVANÉ' | 'BLOKOVANÉ' | 'ZASTAVENÉ' | 'ALERT';
  verdict_code: string;
  reason_sk: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export function buildDefaultDefaiVaultConfig(
  whitelistedDestinations: string[] = [],
): DefaiVaultConfig {
  return {
    execution_mode: 'SHADOW_MODE',
    kill_switch_active: false,
    daily_spend_cap_usdc: 500,
    max_drawdown_killswitch_bps: MAX_DRAWDOWN_KILLSWITCH_BPS,
    max_slippage_bps: MAX_SLIPPAGE_BPS,
    swap_min_usd: SWAP_MIN_USD,
    bridge_min_usd: BRIDGE_MIN_USD,
    hl_withdraw_alert_usd: HL_WITHDRAW_ALERT_USD,
    btc_cold_sweep_min_usd: BTC_COLD_SWEEP_MIN_USD,
    whitelisted_destinations: whitelistedDestinations,
    updated_at: new Date().toISOString(),
  };
}

export function buildDefaultDefaiAgents(): DefaiAgentProfile[] {
  return [
    {
      agent_key: 'pokladnik',
      display_name_sk: 'Pokladník (Capital Router)',
      role_description_sk:
        'Rozdeľuje týždenný USDC rozpočet na Arbitrum DEX, Solana bridge frontu ($150+) a DeFi Saver WBTC kolaterál.',
      execution_mode: 'SHADOW_MODE',
      enabled: true,
      scope_summary: 'Arbitrum One Hub · ZeroDev Scoped Session Key · Bez práva externého prevodu',
      last_run_at: null,
      last_status: null,
    },
    {
      agent_key: 'exekutor',
      display_name_sk: 'Exekútor (CoW Swap & Jupiter)',
      role_description_sk:
        'Simuluje živé Market a 7D Limit kotácie cez CoW Swap (Arbitrum One) a Jupiter (Solana) s limitom slippage ≤ 0,5 %.',
      execution_mode: 'SHADOW_MODE',
      enabled: true,
      scope_summary: 'CoW Swap MEV-Free + Jupiter v6 + voliteľný Hyperliquid Testnet Trade-Only',
      last_run_at: null,
      last_status: null,
    },
    {
      agent_key: 'zberac_ziskov',
      display_name_sk: 'Zberač ziskov (Trezor & Cold Storage)',
      role_description_sk:
        'Sleduje SKIM & LOCK, chráni BTC cez NO_SELL_LOCK (S_BTC < 45) a spúšťa prahy $25 / $150 / $500.',
      execution_mode: 'SHADOW_MODE',
      enabled: true,
      scope_summary: 'Trezor sUSDS / RWA · Hyperliquid $150 L1 výber alert · Cold BTC $500+ UTXO',
      last_run_at: null,
      last_status: null,
    },
  ];
}
