import {
  AiError,
  type AiConfig,
  type ChatMessage,
  type GenerateResult,
  type ProviderResult,
  type ToolDefinition,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'
import { OPENAI_COMPATIBLE_PROVIDERS } from './providers/registry'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
  /** Function definitions the model may call instead of replying. Omitted
   *  (or empty) is today's plain single-turn text behavior, unchanged. */
  tools?: ToolDefinition[]
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 * When the model requests tool calls instead of replying, `toolCalls` is
 * set on the result and `text`/`handoff` are not meaningful yet — the
 * agentic loop (`agent-loop.ts`) drives the tool-call/tool-result round
 * trip; single-turn callers (the draft route, plain auto-reply with no
 * tools registered) never see a `toolCalls` result since they never pass
 * `tools`.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages, tools } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
    tools,
  }

  let result: ProviderResult
  if (config.provider === 'anthropic') {
    result = await generateAnthropic(providerArgs)
  } else {
    const providerConfig = OPENAI_COMPATIBLE_PROVIDERS[config.provider]
    if (!providerConfig) {
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
    }
    result = await generateOpenAiCompatible({
      ...providerArgs,
      baseUrl: providerConfig.baseUrl,
      providerLabel: providerConfig.label,
    })
  }

  if (result.toolCalls && result.toolCalls.length > 0) {
    return { text: result.text, handoff: false, usage: result.usage, toolCalls: result.toolCalls }
  }

  return parseGeneration(result.text, result.usage)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: GenerateResult['usage'] = null,
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage }
}
