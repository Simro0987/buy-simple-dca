-- BTC Accumulation & Cycle Advisor — Phase 4.10
-- 1. user_wallets: Read-only public wallet registry (Arbitrum EOA, DeFi Saver Smart Wallet, Solana, BTC Cold Storage)
-- 2. user_secrets: AES-256-GCM encrypted API keys (Dual AI: Open-Source + Gemini, Telegram Bot Token + Chat ID)

-- ============================================================================
-- 1. public.user_wallets (strict auth.uid() = user_id RLS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  wallet_type TEXT NOT NULL CHECK (
    wallet_type IN ('ARBITRUM_EOA', 'DEFI_SAVER_ARBITRUM', 'SOLANA', 'BTC_ADDRESS')
  ),
  address TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ,
  last_sync_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_wallets_user_id
  ON public.user_wallets (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_wallets_unique_addr
  ON public.user_wallets (user_id, wallet_type, address);

ALTER TABLE public.user_wallets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users select own user_wallets" ON public.user_wallets;
CREATE POLICY "Users select own user_wallets"
  ON public.user_wallets
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own user_wallets" ON public.user_wallets;
CREATE POLICY "Users insert own user_wallets"
  ON public.user_wallets
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own user_wallets" ON public.user_wallets;
CREATE POLICY "Users update own user_wallets"
  ON public.user_wallets
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own user_wallets" ON public.user_wallets;
CREATE POLICY "Users delete own user_wallets"
  ON public.user_wallets
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ============================================================================
-- 2. public.user_secrets (AES-256-GCM encrypted vault, strict RLS)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_secrets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_key TEXT NOT NULL CHECK (
    secret_key IN (
      'AI_ACTIVE_PROVIDER',
      'AI_OPENSOURCE_PRESET',
      'AI_OPENSOURCE_MODEL',
      'AI_OPENROUTER_API_KEY',
      'AI_GROQ_API_KEY',
      'AI_GEMINI_API_KEY',
      'AI_GEMINI_MODEL',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID'
    )
  ),
  ciphertext TEXT NOT NULL,
  key_hint TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, secret_key)
);

CREATE INDEX IF NOT EXISTS idx_user_secrets_user_id
  ON public.user_secrets (user_id);

ALTER TABLE public.user_secrets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users select own user_secrets" ON public.user_secrets;
CREATE POLICY "Users select own user_secrets"
  ON public.user_secrets
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own user_secrets" ON public.user_secrets;
CREATE POLICY "Users insert own user_secrets"
  ON public.user_secrets
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own user_secrets" ON public.user_secrets;
CREATE POLICY "Users update own user_secrets"
  ON public.user_secrets
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own user_secrets" ON public.user_secrets;
CREATE POLICY "Users delete own user_secrets"
  ON public.user_secrets
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);
