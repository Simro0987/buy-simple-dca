-- ============================================================================
-- DeFAI AI Agenti Hub: Allow encrypted Hyperliquid Trade-Only Agent secrets
-- Non-breaking additive migration extending public.user_secrets CHECK constraint.
-- Master EOA private keys and seed phrases are NEVER accepted or stored.
-- ============================================================================

DO $$
DECLARE
  constraint_rec RECORD;
BEGIN
  -- Drop existing secret_key CHECK constraint(s) on public.user_secrets
  FOR constraint_rec IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_secrets'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%secret_key%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_secrets DROP CONSTRAINT IF EXISTS %I', constraint_rec.conname);
  END LOOP;

  ALTER TABLE public.user_secrets
    ADD CONSTRAINT user_secrets_secret_key_check
    CHECK (
      secret_key IN (
        'AI_ACTIVE_PROVIDER',
        'AI_OPENSOURCE_PRESET',
        'AI_OPENSOURCE_MODEL',
        'AI_OPENROUTER_API_KEY',
        'AI_GROQ_API_KEY',
        'AI_GEMINI_API_KEY',
        'AI_GEMINI_MODEL',
        'TELEGRAM_BOT_TOKEN',
        'TELEGRAM_CHAT_ID',
        'HYPERLIQUID_AGENT_ADDRESS',
        'HYPERLIQUID_AGENT_KEY'
      )
    );
END $$;
