-- ============================================================
-- 037_whatsapp_provider.sql — second WhatsApp connection provider
--
-- Adds an "unofficial" self-hosted provider (evolution-api / Baileys,
-- QR-code pairing) as an alternative to the official Meta WhatsApp
-- Business Cloud API, selectable per account. Until now
-- `whatsapp_config` assumed exactly one row per account (migration
-- 017: "one WhatsApp number per account") and every column was
-- Meta-shaped (`phone_number_id`, `waba_id`, `access_token`).
--
-- What this migration does
--   1. Adds a `provider` discriminator column (default 'meta', so
--      every existing row is backfilled automatically — no explicit
--      UPDATE needed).
--   2. Adds evolution-specific columns: `instance_name`, `base_url`,
--      `api_key` (encrypted the same way `access_token` is),
--      `webhook_secret` (evolution's per-connection webhook auth,
--      since it has no Meta-style HMAC signature scheme), `qr_code`
--      + `qr_expires_at` (transient pairing state).
--   3. Swaps `UNIQUE(account_id)` for `UNIQUE(account_id, provider)`
--      — one row per account PER PROVIDER, so an account can now
--      have one Meta row and one evolution row simultaneously.
--   4. Adds `UNIQUE(instance_name)` — evolution's per-row dedup key,
--      the equivalent of `phone_number_id`'s existing UNIQUE
--      constraint (013) for Meta rows. Both columns are nullable;
--      Postgres UNIQUE allows multiple NULLs, so Meta rows (no
--      instance_name) and evolution rows (no phone_number_id) don't
--      collide with each other.
--   5. Widens the `status` CHECK to add `'qr_pending'` (evolution's
--      "instance created, waiting for QR scan" state).
--   6. Drops NOT NULL on `phone_number_id` and `access_token` — both are
--      Meta-only fields (001_initial_schema.sql) that an evolution row
--      never populates. Application code still enforces them being set
--      for provider='meta' rows via the config route's own validation.
--
-- Call sites that fetch `whatsapp_config` scoped only by `account_id`
-- (assuming a single row) must add `.eq('provider', 'meta')` — that
-- is an application-code change made alongside this migration, not
-- part of it.
--
-- No RLS changes needed: migration 017's `whatsapp_config` policies
-- key on `account_id` via `is_account_member`, already provider-
-- agnostic.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'meta'
    CHECK (provider IN ('meta', 'evolution')),
  ADD COLUMN IF NOT EXISTS instance_name TEXT,
  ADD COLUMN IF NOT EXISTS base_url TEXT,
  ADD COLUMN IF NOT EXISTS api_key TEXT,
  ADD COLUMN IF NOT EXISTS webhook_secret TEXT,
  ADD COLUMN IF NOT EXISTS qr_code TEXT,
  ADD COLUMN IF NOT EXISTS qr_expires_at TIMESTAMPTZ;

-- Replace the one-row-per-account constraint with one-row-per-(account, provider).
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_account_id_key;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_account_id_provider_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_account_id_provider_key UNIQUE (account_id, provider);
  END IF;
END $$;

-- Evolution's per-row dedup key, mirroring phone_number_id's role for Meta rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'whatsapp_config_instance_name_key'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_instance_name_key UNIQUE (instance_name);
  END IF;
END $$;

-- Add the QR-pending state.
ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_status_check;
ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_status_check
  CHECK (status IN ('connected', 'disconnected', 'qr_pending'));

-- Meta-only fields — evolution rows never populate these.
ALTER TABLE whatsapp_config ALTER COLUMN phone_number_id DROP NOT NULL;
ALTER TABLE whatsapp_config ALTER COLUMN access_token DROP NOT NULL;
