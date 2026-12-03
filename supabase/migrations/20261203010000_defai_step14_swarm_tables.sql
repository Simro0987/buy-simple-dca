-- ============================================================================
-- DeFAI Step 1.4: 3-Agent Non-Custodial Execution Swarm (Shadow Mode Default)
-- Non-breaking additive schema with strict RLS (authenticated owner/admin only)
-- Zero plaintext master private keys or seed phrases.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.defai_vault_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  execution_mode TEXT NOT NULL DEFAULT 'SHADOW_MODE'
    CHECK (execution_mode IN ('SHADOW_MODE', 'LIVE_RESTRICTED')),
  kill_switch_active BOOLEAN NOT NULL DEFAULT false,
  daily_spend_cap_usdc NUMERIC NOT NULL DEFAULT 500 CHECK (daily_spend_cap_usdc >= 0),
  max_drawdown_killswitch_bps INTEGER NOT NULL DEFAULT 1000 CHECK (max_drawdown_killswitch_bps > 0),
  max_slippage_bps INTEGER NOT NULL DEFAULT 50 CHECK (max_slippage_bps > 0 AND max_slippage_bps <= 500),
  swap_min_usd NUMERIC NOT NULL DEFAULT 25 CHECK (swap_min_usd >= 1),
  bridge_min_usd NUMERIC NOT NULL DEFAULT 150 CHECK (bridge_min_usd >= 10),
  hl_withdraw_alert_usd NUMERIC NOT NULL DEFAULT 150 CHECK (hl_withdraw_alert_usd >= 10),
  btc_cold_sweep_min_usd NUMERIC NOT NULL DEFAULT 500 CHECK (btc_cold_sweep_min_usd >= 100),
  whitelisted_destinations JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id)
);

CREATE TABLE IF NOT EXISTS public.defai_agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL CHECK (agent_key IN ('pokladnik', 'exekutor', 'zberac_ziskov')),
  display_name_sk TEXT NOT NULL,
  role_description_sk TEXT NOT NULL,
  execution_mode TEXT NOT NULL DEFAULT 'SHADOW_MODE'
    CHECK (execution_mode IN ('SHADOW_MODE', 'LIVE_RESTRICTED')),
  enabled BOOLEAN NOT NULL DEFAULT true,
  scope_summary TEXT NOT NULL DEFAULT '',
  last_run_at TIMESTAMPTZ,
  last_status TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, agent_key)
);

CREATE TABLE IF NOT EXISTS public.defai_agent_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  agent_key TEXT NOT NULL CHECK (agent_key IN ('pokladnik', 'exekutor', 'zberac_ziskov', 'system')),
  agent_name_sk TEXT NOT NULL,
  execution_mode TEXT NOT NULL DEFAULT 'SHADOW_MODE'
    CHECK (execution_mode IN ('SHADOW_MODE', 'LIVE_RESTRICTED')),
  status TEXT NOT NULL CHECK (status IN ('SIMULATED', 'BLOCKED', 'HALTED', 'ALERT')),
  status_sk TEXT NOT NULL,
  verdict_code TEXT NOT NULL,
  reason_sk TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_defai_agent_logs_user_created
  ON public.defai_agent_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_defai_agent_logs_run_id
  ON public.defai_agent_logs (run_id);

-- Strict Row Level Security (authenticated owner / admin role only)
ALTER TABLE public.defai_vault_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.defai_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.defai_agent_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'defai_vault_config' AND policyname = 'defai_vault_config_owner_all'
  ) THEN
    CREATE POLICY defai_vault_config_owner_all ON public.defai_vault_config
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'defai_agents' AND policyname = 'defai_agents_owner_all'
  ) THEN
    CREATE POLICY defai_agents_owner_all ON public.defai_agents
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'defai_agent_logs' AND policyname = 'defai_agent_logs_owner_all'
  ) THEN
    CREATE POLICY defai_agent_logs_owner_all ON public.defai_agent_logs
      FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;
