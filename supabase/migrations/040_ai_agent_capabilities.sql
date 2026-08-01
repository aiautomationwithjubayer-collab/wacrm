-- ============================================================
-- 040_ai_agent_capabilities.sql — e-commerce AI agent tool-calling flags
--
-- Adds per-account capability toggles to `ai_configs`, mirroring the
-- reference `AiAgent` capability-flag design (send_product_card,
-- place_order, complaint_handling_enabled, delivery_status_lookup_enabled,
-- image_product_match_enabled, send_collection_carousel). The AI reply
-- pipeline's tool registry (`src/lib/ai/tools/registry.ts`) filters the
-- full tool set by these flags — an account with everything off gets an
-- empty tools array and the agentic loop behaves exactly like today's
-- plain-text `generateReply` (zero behavior change on upgrade).
--
-- All flags default OFF: an existing account sees no change until the
-- owner opts in via Settings.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS send_product_card_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS send_collection_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS image_product_match_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS place_order_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS complaint_handling_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_status_lookup_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS order_fields text[] NOT NULL
    DEFAULT ARRAY['Name', 'Phone', 'Address', 'Product', 'Quantity'];
