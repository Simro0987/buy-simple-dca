export type AssetCategory =
  | 'CORE'
  | 'PROXY'
  | 'SATELLITE'
  | 'HIGH_BETA'
  | 'VAULT_AMMO'
  | 'VAULT_PERMANENT';

export type AssetNetwork = 'ARBITRUM' | 'SOLANA' | 'HYPEREVM' | 'NEAR';

export type AdvisorSymbol =
  | 'BTC'
  | 'MSTRx'
  | 'wstETH'
  | 'SOL'
  | 'AAVE'
  | 'LINK'
  | 'HYPE'
  | 'PENDLE'
  | 'RENDER'
  | 'UNI'
  | 'NEAR'
  | 'BMNR'
  | 'sUSDS'
  | 'GLDx'
  | 'SPYx'
  | 'BRK.Bx';

export interface AdvisorAssetDef {
  symbol: AdvisorSymbol;
  name: string;
  executionTicker: string;
  category: AssetCategory;
  network: AssetNetwork;
  dexVenue:
    | 'CoW Swap / Matcha'
    | 'Jupiter'
    | 'Hyperliquid Spot (HyperCore)'
    | 'Ref / Rhea Finance'
    | 'Jupiter / NYSE';
  minOrderUsd: number;
  portfolioCapPct: number | null;
  vaultTargetPct: number | null;
  displayOrder: number;
  isActiveByDefault: boolean;
}

export const ADVISOR_ASSETS: readonly AdvisorAssetDef[] = [
  {
    symbol: 'BTC',
    name: 'Bitcoin (WBTC / BTC)',
    executionTicker: 'WBTC',
    category: 'CORE',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: null,
    vaultTargetPct: null,
    displayOrder: 1,
    isActiveByDefault: true,
  },
  {
    symbol: 'MSTRx',
    name: 'Strategy (MSTRx)',
    executionTicker: 'MSTRx',
    category: 'PROXY',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 25,
    portfolioCapPct: 15,
    vaultTargetPct: null,
    displayOrder: 2,
    isActiveByDefault: true,
  },
  {
    symbol: 'wstETH',
    name: 'Wrapped stETH',
    executionTicker: 'wstETH',
    category: 'SATELLITE',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: 12,
    vaultTargetPct: null,
    displayOrder: 3,
    isActiveByDefault: true,
  },
  {
    symbol: 'SOL',
    name: 'Solana',
    executionTicker: 'SOL',
    category: 'SATELLITE',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 15,
    portfolioCapPct: 12,
    vaultTargetPct: null,
    displayOrder: 4,
    isActiveByDefault: true,
  },
  {
    symbol: 'AAVE',
    name: 'Aave',
    executionTicker: 'AAVE',
    category: 'SATELLITE',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: 12,
    vaultTargetPct: null,
    displayOrder: 5,
    isActiveByDefault: true,
  },
  {
    symbol: 'LINK',
    name: 'Chainlink',
    executionTicker: 'LINK',
    category: 'SATELLITE',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: 12,
    vaultTargetPct: null,
    displayOrder: 6,
    isActiveByDefault: true,
  },
  {
    symbol: 'HYPE',
    name: 'Hyperliquid',
    executionTicker: 'HYPE',
    category: 'HIGH_BETA',
    network: 'HYPEREVM',
    dexVenue: 'Hyperliquid Spot (HyperCore)',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 7,
    isActiveByDefault: true,
  },
  {
    symbol: 'PENDLE',
    name: 'Pendle',
    executionTicker: 'PENDLE',
    category: 'HIGH_BETA',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 8,
    isActiveByDefault: true,
  },
  {
    symbol: 'RENDER',
    name: 'Render',
    executionTicker: 'RENDER',
    category: 'HIGH_BETA',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 9,
    isActiveByDefault: true,
  },
  {
    symbol: 'UNI',
    name: 'Uniswap',
    executionTicker: 'UNI',
    category: 'HIGH_BETA',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 14,
    isActiveByDefault: false,
  },
  {
    symbol: 'NEAR',
    name: 'NEAR Protocol',
    executionTicker: 'NEAR',
    category: 'HIGH_BETA',
    network: 'NEAR',
    dexVenue: 'Ref / Rhea Finance',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 15,
    isActiveByDefault: false,
  },
  {
    symbol: 'BMNR',
    name: 'BitMine Immersion (BMNR)',
    executionTicker: 'BMNR',
    category: 'PROXY',
    network: 'SOLANA',
    dexVenue: 'Jupiter / NYSE',
    minOrderUsd: 25,
    portfolioCapPct: 15,
    vaultTargetPct: null,
    displayOrder: 16,
    isActiveByDefault: false,
  },
  {
    symbol: 'sUSDS',
    name: 'Sky Savings USDS',
    executionTicker: 'sUSDS',
    category: 'VAULT_AMMO',
    network: 'ARBITRUM',
    dexVenue: 'CoW Swap / Matcha',
    minOrderUsd: 0,
    portfolioCapPct: null,
    vaultTargetPct: 65,
    displayOrder: 10,
    isActiveByDefault: true,
  },
  {
    symbol: 'GLDx',
    name: 'Tokenized Gold (GLDx)',
    executionTicker: 'GLDx',
    category: 'VAULT_AMMO',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 0,
    portfolioCapPct: null,
    vaultTargetPct: 15,
    displayOrder: 11,
    isActiveByDefault: true,
  },
  {
    symbol: 'SPYx',
    name: 'Tokenized S&P 500',
    executionTicker: 'SPYx',
    category: 'VAULT_PERMANENT',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 0,
    portfolioCapPct: null,
    vaultTargetPct: 13,
    displayOrder: 12,
    isActiveByDefault: true,
  },
  {
    symbol: 'BRK.Bx',
    name: 'Berkshire Hathaway B',
    executionTicker: 'BRK.Bx',
    category: 'VAULT_PERMANENT',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 0,
    portfolioCapPct: null,
    vaultTargetPct: 7,
    displayOrder: 13,
    isActiveByDefault: true,
  },
] as const;

export const ALL_DCA_ASSETS = ADVISOR_ASSETS.filter(
  (a) => a.category === 'CORE' || a.category === 'PROXY' || a.category === 'SATELLITE' || a.category === 'HIGH_BETA',
);

export const DCA_ASSETS = ALL_DCA_ASSETS.filter((a) => a.isActiveByDefault);

export const OPTIONAL_DCA_SYMBOLS: readonly AdvisorSymbol[] = ['RENDER', 'UNI', 'NEAR', 'BMNR'];

export const VAULT_ASSETS = ADVISOR_ASSETS.filter(
  (a) => a.category === 'VAULT_AMMO' || a.category === 'VAULT_PERMANENT',
);

export const VAULT_AMMO_SYMBOLS: readonly AdvisorSymbol[] = ['sUSDS', 'GLDx'];
export const VAULT_PERMANENT_SYMBOLS: readonly AdvisorSymbol[] = ['SPYx', 'BRK.Bx'];
export const DCA_SYMBOLS: readonly AdvisorSymbol[] = DCA_ASSETS.map((a) => a.symbol);
export const DEFAULT_ACTIVE_DCA_SYMBOLS: readonly AdvisorSymbol[] = DCA_SYMBOLS;

export const STAKING_YIELD_ELIGIBLE_DCA_SYMBOLS: readonly AdvisorSymbol[] = ['wstETH', 'SOL', 'HYPE'];

export const ASSET_MAP: Record<AdvisorSymbol, AdvisorAssetDef> = Object.fromEntries(
  ADVISOR_ASSETS.map((a) => [a.symbol, a]),
) as Record<AdvisorSymbol, AdvisorAssetDef>;

export function resolveActiveDcaAssets(activeSymbols?: readonly AdvisorSymbol[] | null): AdvisorAssetDef[] {
  if (!activeSymbols || activeSymbols.length === 0) {
    return [...DCA_ASSETS];
  }
  const set = new Set<AdvisorSymbol>(activeSymbols);
  set.add('BTC'); // Core BTC is permanently locked ON
  return ALL_DCA_ASSETS.filter((a) => set.has(a.symbol));
}

export function isVaultAsset(symbol: AdvisorSymbol): boolean {
  const cat = ASSET_MAP[symbol]?.category;
  return cat === 'VAULT_AMMO' || cat === 'VAULT_PERMANENT';
}

export type CycleMarketPhase = 'BULL_MARKET' | 'BEAR_MARKET';

export type AdvisorTxType =
  | 'BUY_DCA'
  | 'BUY_LIMIT'
  | 'ROTATE_TO_BTC'
  | 'DRIP_OUT_VAULT'
  | 'DRIP_IN_BTC'
  | 'VAULT_BRIDGE'
  | 'COLD_STORAGE_MOVE'
  | 'AAVE_BOOST'
  | 'AAVE_REPAY'
  | 'STAKING_YIELD'
  // Phase 1 journal-only events (no quantity effect on holdings)
  | 'LIMIT_UNFILLED'
  | 'BATCH_TRANSFER'
  | 'DEFI_LEVERAGE'
  // Phase 2 lifecycle events (discovery positions)
  | 'POSITION_ADDED'
  | 'REMOVAL_CONFIRMED'
  | 'POSITION_REMOVED';

export type LimitOrderStatus = 'OPEN' | 'FILLED' | 'EXPIRED' | 'CANCELLED';

export interface HysteresisFlags {
  above_50d_ema?: boolean;
  above_200w_sma?: boolean;
  btc_floor_active?: boolean;
  last_s_btc_zone_id?: string;
}

export interface SystemState {
  cycle_phase: CycleMarketPhase;
  last_ath_date: string; // YYYY-MM-DD
  last_ath_price: number;
  last_low_date: string | null;
  last_low_price: number | null;
  ewma_bear_weeks: number;
  ewma_bull_weeks: number;
  cash_reserve_usd: number;
  cold_storage_btc: number;
  defi_collateral_wbtc: number;
  defi_initial_collateral_wbtc: number;
  defi_debt_usdc: number;
  pending_cold_storage_usd: number;
  pending_solana_bridge_usd: number;
  mstr_btc_holdings: number;
  mstr_diluted_shares: number;
  hysteresis_flags: HysteresisFlags;
  initial_balances: Partial<Record<AdvisorSymbol, number>>;
  active_dca_symbols?: AdvisorSymbol[];
  updated_at: string;
}

export const DEFAULT_SYSTEM_STATE: SystemState = {
  cycle_phase: 'BEAR_MARKET',
  last_ath_date: '2025-10-06',
  last_ath_price: 126198,
  last_low_date: null,
  last_low_price: null,
  ewma_bear_weeks: 54.7,
  ewma_bull_weeks: 151.4,
  cash_reserve_usd: 0,
  cold_storage_btc: 0,
  defi_collateral_wbtc: 0,
  defi_initial_collateral_wbtc: 0,
  defi_debt_usdc: 0,
  pending_cold_storage_usd: 0,
  pending_solana_bridge_usd: 0,
  mstr_btc_holdings: 580955,
  mstr_diluted_shares: 305000000,
  hysteresis_flags: {},
  initial_balances: {},
  active_dca_symbols: [...DEFAULT_ACTIVE_DCA_SYMBOLS],
  updated_at: new Date().toISOString(),
};

export interface AssetMarketMetrics {
  symbol: AdvisorSymbol;
  price_usd: number | null;
  price_btc: number | null;
  change_24h_pct: number | null;
  change_7d_pct: number | null;
  atr_14d_usd: number | null;
  volatility_pct: number | null;
  alt_btc_percentile_2y: number | null;
  alt_btc_20w_sma: number | null;
  alt_btc_90d_low: number | null;
  /** Phase 1: drawdown (positive %) of the last close vs the highest close in the fetched history (≈ ATH) */
  drawdown_from_ath_pct?: number | null;
  /** Phase 6: daily Wilder RSI(14) and weekly pivot S1 from the same free daily candles */
  rsi_14d?: number | null;
  s1_support_usd?: number | null;
  source: string;
  sanity_ok: boolean;
  sanity_reason: string | null;
}

export interface MarketCache {
  id: string;
  updated_at: string;
  fetched_at?: string;
  btc_price_usd: number | null;
  btc_200w_sma: number | null;
  btc_50w_sma: number | null;
  btc_200d_sma: number | null;
  btc_50d_ema: number | null;
  btc_weekly_rsi: number | null;
  btc_realized_price: number | null;
  mvrv_source: 'ONCHAIN' | 'FALLBACK_200WSMA' | null;
  fear_greed_index: number | null;
  mstr_mnav: number | null;
  /** Phase 4: true when mstr_mnav is the last known value (NASDAQ closed / API gap) */
  mstr_mnav_is_last_known?: boolean;
  aave_usdc_borrow_apy?: number | null;
  aave_apy_source?: 'DEFILLAMA_LIVE' | 'ONCHAIN_RPC' | 'UNAVAILABLE' | null;
  nasdaq_open: boolean;
  sanity_status: 'OK' | 'STALE' | 'VERIFY_DATA';
  sanity_warnings: string[];
  diagnostics?: {
    sources: Record<string, string>;
    fetched_count: number;
    total_count: number;
    warnings: string[];
    aave_apy_source: string;
  };
  payload: {
    assets: Partial<Record<AdvisorSymbol, AssetMarketMetrics>>;
    btc_ratio_200w_series: number[];
    btc_rsi_4y_series: number[];
    mstr_btc_holdings: number;
    mstr_diluted_shares: number;
  };
}

export interface AdvisorTransaction {
  id: string;
  created_at: string;
  tx_type: AdvisorTxType;
  asset_symbol: AdvisorSymbol;
  quantity: number;
  price_usd: number;
  total_usd: number;
  btc_price_at_tx: number;
  price_in_btc: number;
  benchmark_btc_qty: number;
  note: string | null;
}

export interface AdvisorLimitOrder {
  id: string;
  created_at: string;
  expires_at: string;
  asset_symbol: AdvisorSymbol;
  network: AssetNetwork;
  dex_venue: string;
  target_price_usd: number;
  order_usd: number;
  status: LimitOrderStatus;
  filled_at: string | null;
}

export type ProtocolKey =
  | 'aave-v3-arbitrum'
  | 'sky-susds'
  | 'lido-wsteth'
  | 'pendle'
  | 'wbtc-peg';

export type SentinelSeverity = 'OK' | 'WARNING' | 'CRITICAL';

export interface ProtocolAlertRow {
  id?: string;
  checked_at: string;
  protocol_key: ProtocolKey;
  protocol_label: string;
  tvl_usd: number | null;
  tvl_change_24h_pct: number | null;
  peg_price_usd: number | null;
  peg_deviation_pct: number | null;
  severity: SentinelSeverity;
  message: string;
}

export interface AlertNotificationLogRow {
  id?: string;
  alert_key: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
  delivery_status: 'SENT' | 'SKIPPED_NO_CONFIG' | 'FAILED';
  sent_at: string;
}

export interface SanitizedHeadlineItem {
  title: string;
  source: string;
  published_at: string | null;
  injection_stripped: boolean;
}

export interface AiBriefingRow {
  id: string;
  user_id?: string;
  created_at: string;
  provider_model: string;
  s_btc_snapshot: number | null;
  regime_snapshot: string | null;
  macro_shield_active: boolean;
  macro_shield_reasons: string[];
  summary_bullets: string[];
  risk_warnings: string[];
  action_checklist: string[];
  sanitized_headlines: SanitizedHeadlineItem[];
}
