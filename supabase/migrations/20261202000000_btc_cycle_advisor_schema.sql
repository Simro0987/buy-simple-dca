-- BTC Accumulation & Cycle Advisor — Complete Schema (Prompts 1–4)
-- Single-user private app with strict RLS on all user tables.

-- 1. Static asset registry: exact 13 assets on Arbitrum One & Solana
CREATE TABLE IF NOT EXISTS public.assets (
  symbol TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  execution_ticker TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN ('CORE', 'PROXY', 'SATELLITE', 'HIGH_BETA', 'VAULT_AMMO', 'VAULT_PERMANENT')
  ),
  network TEXT NOT NULL CHECK (network IN ('ARBITRUM', 'SOLANA')),
  dex_venue TEXT NOT NULL,
  min_order_usd NUMERIC NOT NULL DEFAULT 15,
  portfolio_cap_pct NUMERIC,
  vault_target_pct NUMERIC,
  display_order INTEGER NOT NULL
);

ALTER TABLE public.assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read assets" ON public.assets;
CREATE POLICY "Authenticated users can read assets"
  ON public.assets
  FOR SELECT
  TO authenticated
  USING (true);

INSERT INTO public.assets (
  symbol, name, execution_ticker, category, network, dex_venue,
  min_order_usd, portfolio_cap_pct, vault_target_pct, display_order
) VALUES
  ('BTC',    'Bitcoin (WBTC / BTC)', 'WBTC',   'CORE',            'ARBITRUM', 'CoW Swap / Matcha', 15, NULL, NULL,  1),
  ('MSTRx',  'Strategy (MSTRx)',     'MSTRx',  'PROXY',           'SOLANA',   'Jupiter',           25,   15, NULL,  2),
  ('wstETH', 'Wrapped stETH',        'wstETH', 'SATELLITE',       'ARBITRUM', 'CoW Swap / Matcha', 15,   12, NULL,  3),
  ('SOL',    'Solana',               'SOL',    'SATELLITE',       'SOLANA',   'Jupiter',           15,   12, NULL,  4),
  ('AAVE',   'Aave',                 'AAVE',   'SATELLITE',       'ARBITRUM', 'CoW Swap / Matcha', 15,   12, NULL,  5),
  ('LINK',   'Chainlink',            'LINK',   'SATELLITE',       'ARBITRUM', 'CoW Swap / Matcha', 15,   12, NULL,  6),
  ('HYPE',   'Hyperliquid',          'HYPE',   'HIGH_BETA',       'SOLANA',   'Jupiter',           15,    8, NULL,  7),
  ('PENDLE', 'Pendle',               'PENDLE', 'HIGH_BETA',       'ARBITRUM', 'CoW Swap / Matcha', 15,    8, NULL,  8),
  ('RENDER', 'Render',               'RENDER', 'HIGH_BETA',       'SOLANA',   'Jupiter',           15,    8, NULL,  9),
  ('sUSDS',  'Sky Savings USDS',     'sUSDS',  'VAULT_AMMO',      'ARBITRUM', 'CoW Swap / Matcha',  0, NULL,   65, 10),
  ('GLDx',   'Tokenized Gold (GLDx)','GLDx',   'VAULT_AMMO',      'SOLANA',   'Jupiter',            0, NULL,   15, 11),
  ('SPYx',   'Tokenized S&P 500',    'SPYx',   'VAULT_PERMANENT', 'SOLANA',   'Jupiter',            0, NULL,   13, 12),
  ('BRK.Bx', 'Berkshire Hathaway B', 'BRK.Bx', 'VAULT_PERMANENT', 'SOLANA',   'Jupiter',            0, NULL,    7, 13)
ON CONFLICT (symbol) DO UPDATE SET
  name = EXCLUDED.name,
  execution_ticker = EXCLUDED.execution_ticker,
  category = EXCLUDED.category,
  network = EXCLUDED.network,
  dex_venue = EXCLUDED.dex_venue,
  min_order_usd = EXCLUDED.min_order_usd,
  portfolio_cap_pct = EXCLUDED.portfolio_cap_pct,
  vault_target_pct = EXCLUDED.vault_target_pct,
  display_order = EXCLUDED.display_order;

-- 2. Per-user system_state
CREATE TABLE IF NOT EXISTS public.system_state (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  cycle_phase TEXT NOT NULL DEFAULT 'BEAR_MARKET' CHECK (cycle_phase IN ('BULL_MARKET', 'BEAR_MARKET')),
  last_ath_date DATE NOT NULL DEFAULT '2025-10-06',
  last_ath_price NUMERIC NOT NULL DEFAULT 126198,
  last_low_date DATE,
  last_low_price NUMERIC,
  ewma_bear_weeks NUMERIC NOT NULL DEFAULT 54.7,
  ewma_bull_weeks NUMERIC NOT NULL DEFAULT 151.4,
  cash_reserve_usd NUMERIC NOT NULL DEFAULT 0,
  cold_storage_btc NUMERIC NOT NULL DEFAULT 0,
  defi_collateral_wbtc NUMERIC NOT NULL DEFAULT 0,
  defi_initial_collateral_wbtc NUMERIC NOT NULL DEFAULT 0,
  defi_debt_usdc NUMERIC NOT NULL DEFAULT 0,
  pending_solana_bridge_usd NUMERIC NOT NULL DEFAULT 0,
  mstr_btc_holdings NUMERIC NOT NULL DEFAULT 580955,
  mstr_diluted_shares NUMERIC NOT NULL DEFAULT 305000000,
  hysteresis_flags JSONB NOT NULL DEFAULT '{}'::jsonb,
  initial_balances JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.system_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own system_state" ON public.system_state;
CREATE POLICY "Users manage own system_state"
  ON public.system_state
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. Transactions journal (DCA, 7D Limits, Rotations, Vault Drip, Cold Storage)
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  tx_type TEXT NOT NULL CHECK (
    tx_type IN (
      'BUY_DCA',
      'BUY_LIMIT',
      'ROTATE_TO_BTC',
      'DRIP_OUT_VAULT',
      'DRIP_IN_BTC',
      'VAULT_BRIDGE',
      'COLD_STORAGE_MOVE'
    )
  ),
  asset_symbol TEXT NOT NULL REFERENCES public.assets(symbol),
  quantity NUMERIC NOT NULL,
  price_usd NUMERIC NOT NULL,
  total_usd NUMERIC NOT NULL,
  btc_price_at_tx NUMERIC NOT NULL,
  price_in_btc NUMERIC NOT NULL,
  benchmark_btc_qty NUMERIC NOT NULL DEFAULT 0,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_created
  ON public.transactions (user_id, created_at DESC);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own transactions" ON public.transactions;
CREATE POLICY "Users manage own transactions"
  ON public.transactions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 4. 7-day Limit Orders
CREATE TABLE IF NOT EXISTS public.limit_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  asset_symbol TEXT NOT NULL REFERENCES public.assets(symbol),
  network TEXT NOT NULL CHECK (network IN ('ARBITRUM', 'SOLANA')),
  dex_venue TEXT NOT NULL,
  target_price_usd NUMERIC NOT NULL,
  order_usd NUMERIC NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'FILLED', 'EXPIRED', 'CANCELLED')),
  filled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_limit_orders_user_status
  ON public.limit_orders (user_id, status, expires_at);

ALTER TABLE public.limit_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own limit_orders" ON public.limit_orders;
CREATE POLICY "Users manage own limit_orders"
  ON public.limit_orders
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 5. Live Market Cache (updated server-side by sync-market-data Edge Function)
CREATE TABLE IF NOT EXISTS public.market_cache (
  id TEXT PRIMARY KEY DEFAULT 'latest',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  btc_price_usd NUMERIC,
  btc_200w_sma NUMERIC,
  btc_50w_sma NUMERIC,
  btc_200d_sma NUMERIC,
  btc_50d_ema NUMERIC,
  btc_weekly_rsi NUMERIC,
  btc_realized_price NUMERIC,
  mvrv_source TEXT CHECK (mvrv_source IN ('ONCHAIN', 'FALLBACK_200WSMA')),
  fear_greed_index INTEGER,
  mstr_mnav NUMERIC,
  nasdaq_open BOOLEAN NOT NULL DEFAULT false,
  sanity_status TEXT NOT NULL DEFAULT 'OK' CHECK (sanity_status IN ('OK', 'STALE', 'VERIFY_DATA')),
  sanity_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE public.market_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read market_cache" ON public.market_cache;
CREATE POLICY "Authenticated users read market_cache"
  ON public.market_cache
  FOR SELECT
  TO authenticated
  USING (true);
