// Phase 9 — local execution settings (device only): Dry-Run (default ON), max USD per API order (default $500),
// default deep-link DEX per network, per-token venue override, public read-only exchange addresses (for sweep).
import type { ExecNetwork } from './tokens';

export interface ExecSettings {
  dryRun: boolean;
  maxOrderUsd: number;
  defaultDex: Record<ExecNetwork, string>;
  /** token symbol → provider id */
  tokenVenue: Record<string, string>;
  /** public addresses (read-only) */
  hyperliquidAddress: string;
  lighterAccountIndex: string;
}

export const EXEC_SETTINGS_KEY = 'phase9_exec_settings_v1';
export const EXEC_SETTINGS_EVENT = 'phase9-exec-settings-changed';
export const DEFAULT_MAX_ORDER_USD = 500;

export const DEFAULT_EXEC_SETTINGS: ExecSettings = {
  dryRun: true,
  maxOrderUsd: DEFAULT_MAX_ORDER_USD,
  defaultDex: { ARBITRUM: 'cowswap', SOLANA: 'jupiter' },
  tokenVenue: {},
  hyperliquidAddress: '',
  lighterAccountIndex: '',
};

export function readExecSettings(): ExecSettings {
  try {
    const j = JSON.parse(localStorage.getItem(EXEC_SETTINGS_KEY) ?? 'null');
    if (!j || typeof j !== 'object') return { ...DEFAULT_EXEC_SETTINGS, defaultDex: { ...DEFAULT_EXEC_SETTINGS.defaultDex } };
    const max = Number(j.maxOrderUsd);
    return {
      dryRun: typeof j.dryRun === 'boolean' ? j.dryRun : true,
      maxOrderUsd: Number.isFinite(max) && max > 0 ? max : DEFAULT_MAX_ORDER_USD,
      defaultDex: { ARBITRUM: j.defaultDex?.ARBITRUM ?? 'cowswap', SOLANA: j.defaultDex?.SOLANA ?? 'jupiter' },
      tokenVenue: j.tokenVenue && typeof j.tokenVenue === 'object' ? j.tokenVenue : {},
      hyperliquidAddress: typeof j.hyperliquidAddress === 'string' ? j.hyperliquidAddress : '',
      lighterAccountIndex: typeof j.lighterAccountIndex === 'string' ? j.lighterAccountIndex : '',
    };
  } catch {
    return { ...DEFAULT_EXEC_SETTINGS, defaultDex: { ...DEFAULT_EXEC_SETTINGS.defaultDex } };
  }
}

export function writeExecSettings(patch: Partial<ExecSettings>): ExecSettings {
  const next = { ...readExecSettings(), ...patch };
  try {
    localStorage.setItem(EXEC_SETTINGS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(EXEC_SETTINGS_EVENT));
  } catch {
    /* storage unavailable */
  }
  return next;
}
