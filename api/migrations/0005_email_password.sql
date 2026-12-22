-- Email + password accounts alongside existing SIWE wallet users.
-- Passwords are stored only as a scrypt hash in password_hash (never plaintext).
-- RLS still keys off auth.uid() = JWT sub, so email users get the same per-user isolation.

ALTER TABLE auth.users ALTER COLUMN wallet_address DROP NOT NULL;

DO $$
DECLARE cname text;
BEGIN
  FOR cname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'auth.users'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%wallet_address%'
  LOOP
    EXECUTE format('ALTER TABLE auth.users DROP CONSTRAINT %I', cname);
  END LOOP;
END $$;

ALTER TABLE auth.users
  ADD CONSTRAINT users_wallet_address_format
  CHECK (wallet_address IS NULL OR wallet_address ~ '^0x[0-9a-f]{40}$');

ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS password_hash text;

ALTER TABLE auth.users
  ADD CONSTRAINT users_identity_present
  CHECK (
    (wallet_address IS NOT NULL AND password_hash IS NULL)
    OR (wallet_address IS NULL AND email IS NOT NULL AND password_hash IS NOT NULL)
  );

-- Unique among password accounts only: optional Supabase imports may still carry an email
-- on a SIWE wallet row without a password_hash.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx
  ON auth.users (lower(email))
  WHERE email IS NOT NULL AND password_hash IS NOT NULL;
