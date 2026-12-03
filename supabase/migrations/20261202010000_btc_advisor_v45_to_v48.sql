-- BTC Accumulation & Cycle Advisor — Phases 4.5, 4.6, 4.7, 4.8 (Non-Breaking Upgrade)
-- Covers:
--   4.5: Aave V3 Borrow APY in market_cache, pending_cold_storage_usd in system_state,
--        AAVE_BOOST / AAVE_REPAY / STAKING_YIELD in transactions
--   4.6: protocol_alerts table + RLS + Daily 06:00 UTC (07:00 CET) pg_cron/pg_net schedule
--   4.7: assets.is_active + HYPEREVM/NEAR networks + HYPE on HyperCore + UNI/NEAR/BMNR (inactive by default),
--        alert_notifications_log table + RLS
--   4.8: ai_briefings table with strict user-scoped RLS (auth.uid() = user_id)

-- ============================================================================
-- 1. PHASE 4.5 — market_cache, system_state, transactions
-- ============================================================================
ALTER TABLE public.market_cache
  ADD COLUMN IF NOT EXISTS aave_usdc_borrow_apy NUMERIC,
  ADD COLUMN IF NOT EXISTS aave_apy_source TEXT,
  ADD COLUMN IF NOT EXISTS fetched_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'market_cache_aave_apy_source_check'
  ) THEN
    ALTER TABLE public.market_cache
      ADD CONSTRAINT market_cache_aave_apy_source_check
      CHECK (aave_apy_source IS NULL OR aave_apy_source IN ('DEFILLAMA_LIVE', 'UNAVAILABLE'));
  END IF;
END $$;

ALTER TABLE public.system_state
  ADD COLUMN IF NOT EXISTS pending_cold_storage_usd NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS active_dca_symbols JSONB;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.transactions'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%tx_type%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.transactions DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.transactions
    ADD CONSTRAINT transactions_tx_type_check CHECK (
      tx_type IN (
        'BUY_DCA',
        'BUY_LIMIT',
        'ROTATE_TO_BTC',
        'DRIP_OUT_VAULT',
        'DRIP_IN_BTC',
        'VAULT_BRIDGE',
        'COLD_STORAGE_MOVE',
        'AAVE_BOOST',
        'AAVE_REPAY',
        'STAKING_YIELD'
      )
    );
END $$;

-- ============================================================================
-- 2. PHASE 4.6 — protocol_alerts table + RLS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.protocol_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  protocol_key TEXT NOT NULL CHECK (
    protocol_key IN ('aave-v3-arbitrum', 'sky-susds', 'lido-wsteth', 'pendle', 'wbtc-peg')
  ),
  protocol_label TEXT NOT NULL,
  tvl_usd NUMERIC,
  tvl_change_24h_pct NUMERIC,
  peg_price_usd NUMERIC,
  peg_deviation_pct NUMERIC,
  severity TEXT NOT NULL CHECK (severity IN ('OK', 'WARNING', 'CRITICAL')),
  message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_protocol_alerts_key_checked
  ON public.protocol_alerts (protocol_key, checked_at DESC);

ALTER TABLE public.protocol_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read protocol_alerts" ON public.protocol_alerts;
CREATE POLICY "Authenticated users can read protocol_alerts"
  ON public.protocol_alerts
  FOR SELECT
  TO authenticated
  USING (true);

-- ============================================================================
-- 3. PHASE 4.7 — assets upgrades (is_active, HYPEREVM/NEAR, UNI/NEAR/BMNR) & alert_notifications_log
-- ============================================================================
ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.assets'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%network%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.assets DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.assets
    ADD CONSTRAINT assets_network_check
    CHECK (network IN ('ARBITRUM', 'SOLANA', 'HYPEREVM', 'NEAR'));
END $$;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'public.limit_orders'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%network%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.limit_orders DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.limit_orders
    ADD CONSTRAINT limit_orders_network_check
    CHECK (network IN ('ARBITRUM', 'SOLANA', 'HYPEREVM', 'NEAR'));
END $$;

-- Move HYPE to native HyperCore (HYPEREVM)
UPDATE public.assets
SET network = 'HYPEREVM',
    dex_venue = 'Hyperliquid Spot (HyperCore)'
WHERE symbol = 'HYPE';

-- Insert 3 optional DCA assets (inactive by default so default 9-asset behavior is unchanged)
INSERT INTO public.assets (
  symbol, name, execution_ticker, category, network, dex_venue,
  min_order_usd, portfolio_cap_pct, vault_target_pct, display_order, is_active
) VALUES
  ('UNI',  'Uniswap',                  'UNI',  'HIGH_BETA', 'ARBITRUM', 'CoW Swap / Matcha', 15,  8, NULL, 14, false),
  ('NEAR', 'NEAR Protocol',            'NEAR', 'HIGH_BETA', 'NEAR',     'Ref / Rhea Finance', 15,  8, NULL, 15, false),
  ('BMNR', 'BitMine Immersion (BMNR)', 'BMNR', 'PROXY',     'SOLANA',   'Jupiter / NYSE',     25, 15, NULL, 16, false)
ON CONFLICT (symbol) DO UPDATE SET
  name = EXCLUDED.name,
  execution_ticker = EXCLUDED.execution_ticker,
  category = EXCLUDED.category,
  network = EXCLUDED.network,
  dex_venue = EXCLUDED.dex_venue,
  min_order_usd = EXCLUDED.min_order_usd,
  portfolio_cap_pct = EXCLUDED.portfolio_cap_pct,
  display_order = EXCLUDED.display_order;

-- Telegram anti-spam delivery log
CREATE TABLE IF NOT EXISTS public.alert_notifications_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_key TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  message TEXT NOT NULL,
  delivery_status TEXT NOT NULL CHECK (delivery_status IN ('SENT', 'SKIPPED_NO_CONFIG', 'FAILED')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alert_notifications_key_sent
  ON public.alert_notifications_log (alert_key, sent_at DESC);

ALTER TABLE public.alert_notifications_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read alert_notifications_log" ON public.alert_notifications_log;
CREATE POLICY "Authenticated users can read alert_notifications_log"
  ON public.alert_notifications_log
  FOR SELECT
  TO authenticated
  USING (true);

-- ============================================================================
-- 4. PHASE 4.8 — ai_briefings table with strict user-scoped RLS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ai_briefings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  provider_model TEXT NOT NULL,
  s_btc_snapshot NUMERIC,
  regime_snapshot TEXT,
  macro_shield_active BOOLEAN NOT NULL DEFAULT false,
  macro_shield_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_bullets JSONB NOT NULL DEFAULT '[]'::jsonb,
  risk_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  action_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  sanitized_headlines JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ai_briefings_user_created
  ON public.ai_briefings (user_id, created_at DESC);

ALTER TABLE public.ai_briefings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users select own ai_briefings" ON public.ai_briefings;
CREATE POLICY "Users select own ai_briefings"
  ON public.ai_briefings
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own ai_briefings" ON public.ai_briefings;
CREATE POLICY "Users insert own ai_briefings"
  ON public.ai_briefings
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- 5. PHASE 4.6 & 4.7 — Daily Automated Cron (06:00 UTC / 07:00 CET)
-- Safely enables pg_cron + pg_net and schedules daily market sync, sentinel & Telegram check.
-- ============================================================================
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron extension check skipped: %', SQLERRM;
END $$;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_net extension check skipped: %', SQLERRM;
END $$;

DO $$
DECLARE
  v_url TEXT := current_setting('app.settings.supabase_url', true);
  v_cron_secret TEXT := current_setting('app.settings.cron_secret', true);
  v_headers JSONB;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname IN (
      'btc-advisor-daily-market-sync',
      'btc-advisor-daily-security-sentinel',
      'btc-advisor-daily-telegram-alerts'
    );

    IF v_url IS NOT NULL AND length(v_url) > 0 THEN
      v_headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', COALESCE(v_cron_secret, '')
      );

      PERFORM cron.schedule(
        'btc-advisor-daily-market-sync',
        '0 6 * * *',
        format(
          $cmd$SELECT net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb);$cmd$,
          v_url || '/functions/v1/sync-market-data',
          v_headers::text
        )
      );

      PERFORM cron.schedule(
        'btc-advisor-daily-security-sentinel',
        '2 6 * * *',
        format(
          $cmd$SELECT net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb);$cmd$,
          v_url || '/functions/v1/run-security-sentinel',
          v_headers::text
        )
      );

      PERFORM cron.schedule(
        'btc-advisor-daily-telegram-alerts',
        '4 6 * * *',
        format(
          $cmd$SELECT net.http_post(url := %L, headers := %L::jsonb, body := '{"action":"EVALUATE_AND_SEND"}'::jsonb);$cmd$,
          v_url || '/functions/v1/send-telegram-alert',
          v_headers::text
        )
      );
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron scheduling skipped: %', SQLERRM;
END $$;
