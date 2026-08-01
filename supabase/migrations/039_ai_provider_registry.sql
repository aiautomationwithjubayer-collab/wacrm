-- ============================================================
-- 039_ai_provider_registry.sql — multi-provider AI reply assistant
--
-- `ai_configs.provider` and `ai_usage_log.provider` were hardcoded to
-- ('openai', 'anthropic') since migration 029/033. Widens both CHECK
-- constraints to add every OpenAI-compatible provider the app now
-- supports through one generic adapter (src/lib/ai/providers/
-- openai-compatible.ts) — OpenRouter, Google, Groq, DeepSeek, Mistral,
-- Together AI, and xAI. 'anthropic' keeps its own adapter (different
-- request/response shape) and stays in both lists unchanged.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_provider_check;
ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN (
    'openai', 'anthropic', 'openrouter', 'google',
    'groq', 'deepseek', 'mistral', 'together', 'xai'
  ));

ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN (
    'openai', 'anthropic', 'openrouter', 'google',
    'groq', 'deepseek', 'mistral', 'together', 'xai'
  ));
