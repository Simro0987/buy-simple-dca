export type AssetCategory =
  | 'CORE'
  | 'PROXY'
  | 'SATELLITE'
  | 'HIGH_BETA'
  | 'VAULT_AMMO'
  | 'VAULT_PERMANENT';

export type AssetNetwork = 'ARBITRUM' | 'SOLANA';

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
  dexVenue: 'CoW Swap / Matcha' | 'Jupiter';
  minOrderUsd: number;
  portfolioCapPct: number | null;
  vaultTargetPct: number | null;
  displayOrder: number;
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
  },
  {
    symbol: 'HYPE',
    name: 'Hyperliquid',
    executionTicker: 'HYPE',
    category: 'HIGH_BETA',
    network: 'SOLANA',
    dexVenue: 'Jupiter',
    minOrderUsd: 15,
    portfolioCapPct: 8,
    vaultTargetPct: null,
    displayOrder: 7,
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
  },
] as const;

export const DCA_ASSETS = ADVISOR_ASSETS.filter(
  (a) => a.category === 'CORE' || a.category === 'PROXY' || a.category === 'SATELLITE' || a.category === 'HIGH_BETA',
);

export const VAULT_ASSETS = ADVISOR_ASSETS.filter(
  (a) => a.category === 'VAULT_AMMO' || a.category === 'VAULT_PERMANENT',
);

export const VAULT_AMMO_SYMBOLS: readonly AdvisorSymbol[] = ['sUSDS', 'GLDx'];
export const VAULT_PERMANENT_SYMBOLS: readonly AdvisorSymbol[] = ['SPYx', 'BRK.Bx'];
export const DCA_SYMBOLS: readonly AdvisorSymbol[] = DCA_ASSETS.map((a) => a.symbol);

export const ASSET_MAP: Record<AdvisorSymbol, AdvisorAssetDef> = Object.fromEntries(
  ADVISOR_ASSETS.map((a) => [a.symbol, a]),
) as Record<AdvisorSymbol, AdvisorAssetDef>;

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
  | 'COLD_STORAGE_MOVE';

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
  pending_solana_bridge_usd: number;
  mstr_btc_holdings: number;
  mstr_diluted_shares: number;
  hysteresis_flags: HysteresisFlags;
  initial_balances: Partial<Record<AdvisorSymbol, number>>;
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
  pending_solana_bridge_usd: 0,
  mstr_btc_holdings: 580955,
  mstr_diluted_shares: 305000000,
  hysteresis_flags: {},
  initial_balances: {},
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
  source: string;
  sanity_ok: boolean;
  sanity_reason: string | null;
}

export interface MarketCache {
  id: string;
  updated_at: string;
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
  nasdaq_open: boolean;
  sanity_status: 'OK' | 'STALE' | 'VERIFY_DATA';
  sanity_warnings: string[];
  payload: {
    assets: Record<AdvisorSymbol, AssetMarketMetrics>;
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
