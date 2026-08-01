-- ============================================================
-- 043_courier_settings.sql — Steadfast / Pathao courier credentials
--
-- One row per account (an account picks ONE active courier provider at
-- a time — matches the reference `Integration.courier_provider` design).
-- All secrets AES-256-GCM encrypted at rest via the same encrypt/decrypt
-- helper used everywhere else (WhatsApp tokens, AI provider keys).
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS courier_settings (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id                uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  provider                  text NOT NULL CHECK (provider IN ('steadfast', 'pathao')),
  -- Steadfast
  steadfast_api_key         text,
  steadfast_secret_key      text,
  -- Pathao (OAuth2 password grant, credentials fetched fresh per call —
  -- see src/lib/courier/pathao.ts)
  pathao_client_id          text,
  pathao_client_secret      text,
  pathao_username           text,
  pathao_password           text,
  pathao_store_id           text,
  pathao_default_city_id    text,
  pathao_default_zone_id    text,
  pathao_default_area_id    text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE courier_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS courier_settings_select ON courier_settings;
CREATE POLICY courier_settings_select ON courier_settings FOR SELECT
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS courier_settings_insert ON courier_settings;
CREATE POLICY courier_settings_insert ON courier_settings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS courier_settings_update ON courier_settings;
CREATE POLICY courier_settings_update ON courier_settings FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS courier_settings_delete ON courier_settings;
CREATE POLICY courier_settings_delete ON courier_settings FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION public.update_courier_settings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS courier_settings_updated_at ON courier_settings;
CREATE TRIGGER courier_settings_updated_at
  BEFORE UPDATE ON courier_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_courier_settings_updated_at();
