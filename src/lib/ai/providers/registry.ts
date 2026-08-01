// ============================================================
// OpenAI-compatible provider registry.
//
// Every provider here exposes an OpenAI-compatible chat-completions
// endpoint, so the single `generateOpenAiCompatible` adapter works
// against all of them — only the base URL (and, for OpenAI itself,
// nothing extra) varies. `anthropic` is NOT in this registry: its
// request/response shape is genuinely different (native /v1/messages),
// so it keeps its own adapter (`./anthropic.ts`) and is dispatched
// separately in `generate.ts`.
// ============================================================

export const OPENAI_COMPATIBLE_PROVIDERS = {
  openai: {
    label: 'OpenAI (ChatGPT / GPT models)',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
  },
  openrouter: {
    label: 'OpenRouter (all providers in one)',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
  },
  google: {
    label: 'Google (Gemini)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/chat/completions',
  },
  mistral: {
    label: 'Mistral AI',
    baseUrl: 'https://api.mistral.ai/v1/chat/completions',
  },
  together: {
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1/chat/completions',
  },
  xai: {
    label: 'xAI (Grok)',
    baseUrl: 'https://api.x.ai/v1/chat/completions',
  },
} as const

export type OpenAiCompatibleProvider = keyof typeof OPENAI_COMPATIBLE_PROVIDERS
