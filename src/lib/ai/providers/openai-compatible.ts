import { AiError, type ChatMessage, type ProviderResult, type ToolCall } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

interface OpenAiWireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content?: string | OpenAiContentPart[] | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}

interface OpenAiCompatibleResponse {
  choices?: {
    message?: {
      content?: string | null
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
    }
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

/** Translate one `ChatMessage` into OpenAI's wire format — handles plain
 *  text, vision content parts, an assistant tool-call turn, and a tool-
 *  result turn (OpenAI's native `role:'tool'`, unlike Anthropic which has
 *  to fake it as a user turn). */
function toOpenAiMessage(m: ChatMessage): OpenAiWireMessage {
  if (m.role === 'tool') {
    return {
      role: 'tool',
      tool_call_id: m.toolCallId ?? '',
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
    }
  }
  if (m.toolCalls && m.toolCalls.length > 0) {
    return {
      role: 'assistant',
      content: typeof m.content === 'string' && m.content.trim() ? m.content : null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) },
      })),
    }
  }
  if (typeof m.content === 'string') {
    return { role: m.role, content: m.content }
  }
  const content: OpenAiContentPart[] = m.content.map((part) =>
    part.type === 'text'
      ? { type: 'text', text: part.text }
      : { type: 'image_url', image_url: { url: part.url } },
  )
  return { role: m.role, content }
}

function toOpenAiTools(tools: ProviderArgs['tools']) {
  if (!tools || tools.length === 0) return undefined
  return tools.map((t) => ({
    type: 'function' as const,
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }))
}

/**
 * Call an OpenAI-compatible Chat Completions endpoint with the caller's
 * own key. Shared by every provider in `./registry.ts` (OpenAI itself,
 * OpenRouter, Google, Groq, DeepSeek, Mistral, Together AI, xAI) — only
 * `baseUrl` differs between them. Returns the raw assistant text + token
 * usage (handoff parsing happens in `generateReply`), or `toolCalls` when
 * the model requested tools instead of replying.
 */
export async function generateOpenAiCompatible(
  args: ProviderArgs & { baseUrl: string; providerLabel: string },
): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, baseUrl, providerLabel, tools } = args

  // Tool/vision turns are never merged (see mergeConsecutive) — only
  // adjacent plain-text same-role turns collapse, exactly as before.
  const wireMessages: OpenAiWireMessage[] = [
    { role: 'system', content: systemPrompt },
    ...mergeConsecutive(messages).map(toOpenAiMessage),
  ]

  let res: Response
  try {
    res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: wireMessages,
        // Sent as both names: `max_completion_tokens` is OpenAI's current
        // field, `max_tokens` is what most other OpenAI-compatible APIs
        // (OpenRouter, Groq, DeepSeek, Mistral, Together, xAI) expect.
        // An unrecognized field is ignored by every provider tested here
        // rather than rejected, so sending both is safe.
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        max_tokens: MAX_OUTPUT_TOKENS,
        ...(toOpenAiTools(tools) ? { tools: toOpenAiTools(tools) } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError(providerLabel, res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiCompatibleResponse | null
  const message = data?.choices?.[0]?.message
  const usage = normalizeUsage({
    prompt: data?.usage?.prompt_tokens,
    completion: data?.usage?.completion_tokens,
    total: data?.usage?.total_tokens,
  })

  const rawToolCalls = message?.tool_calls ?? []
  if (rawToolCalls.length > 0) {
    const toolCalls: ToolCall[] = rawToolCalls.map((c) => {
      let parsedArgs: unknown = {}
      try {
        parsedArgs = c.function?.arguments ? JSON.parse(c.function.arguments) : {}
      } catch {
        // Malformed JSON from the model — pass the raw string through so
        // the tool's own validation surfaces a clear error to the model.
        parsedArgs = c.function?.arguments
      }
      return { id: c.id ?? '', name: c.function?.name ?? '', arguments: parsedArgs }
    })
    return { text: message?.content ?? '', usage, toolCalls }
  }

  const text = message?.content
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AiError(`${providerLabel} returned an empty response.`, {
      code: 'empty_response',
    })
  }
  return { text, usage }
}
