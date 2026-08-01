-- ============================================================
-- 038_whatsapp_provider_wasender.sql — third WhatsApp connection provider
--
-- Adds WaSenderAPI (a hosted, subscription-based WhatsApp API service
-- that wraps Baileys — QR pairing via their platform, no self-hosting
-- required) as a third `whatsapp_config.provider` value, alongside
-- 'meta' (037) and 'evolution' (037).
--
-- No new columns needed — WaSenderAPI reuses the generic connection
-- columns migration 037 already added for evolution:
--   base_url        → fixed default (https://www.wasenderapi.com/api)
--                      used by the adapter when unset; left overridable
--                      for self-hosted/whitelabel WaSenderAPI deployments.
--   api_key         → the account's WaSenderAPI Personal Access Token
--                      (Bearer auth), AES-256-GCM encrypted like the
--                      evolution api_key.
--   instance_name   → WaSenderAPI's session identifier.
--   webhook_secret  → per-connection secret in the webhook URL path,
--                      since WaSenderAPI's webhooks carry no signature
--                      header (same reasoning as the evolution route).
--   qr_code / qr_expires_at → pairing QR state, same as evolution.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE whatsapp_config DROP CONSTRAINT IF EXISTS whatsapp_config_provider_check;
ALTER TABLE whatsapp_config
  ADD CONSTRAINT whatsapp_config_provider_check
  CHECK (provider IN ('meta', 'evolution', 'wasender'));
