-- BTC Advisor Phase 4.13: Multi-Chain Read-Only Wallets (Add ETHEREUM_EOA & ensure BTC_ADDRESS)
-- Strictly additive & idempotent — preserves all existing user_wallets rows & RLS policies.

ALTER TABLE public.user_wallets
  DROP CONSTRAINT IF EXISTS user_wallets_wallet_type_check;

ALTER TABLE public.user_wallets
  ADD CONSTRAINT user_wallets_wallet_type_check
  CHECK (
    wallet_type IN (
      'ARBITRUM_EOA',
      'DEFI_SAVER_ARBITRUM',
      'SOLANA',
      'ETHEREUM_EOA',
      'BTC_ADDRESS'
    )
  );
