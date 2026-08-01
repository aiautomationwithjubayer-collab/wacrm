import { AiError, type ChatMessage, type ProviderResult, type ToolCall } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_VERSION = '2023-06-01'

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'url'; url: string } | { type: 'base64'; media_type: string; data: string } }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string }

/** Anthropic's `url` source type expects a real HTTP(S) URL their
 *  servers fetch themselves — a `data:` URI (our vision helper's output,
 *  see `ai/vision.ts`) has to go through `base64` source instead. */
function toAnthropicImageSource(url: string): AnthropicContentBlock & { type: 'image' } {
  const dataUriMatch = url.match(/^data:([^;]+);base64,(.+)$/)
  if (dataUriMatch) {
    return { type: 'image', source: { type: 'base64', media_type: dataUriMatch[1], data: dataUriMatch[2] } }
  }
  return { type: 'image', source: { type: 'url', url } }
}

interface AnthropicWireMessage {
  role: 'user' | 'assistant'
  content: string | AnthropicContentBlock[]
}

interface AnthropicResponse {
  content?: (
    | { type: 'text'; text?: string }
    | { type: 'tool_use'; id?: string; name?: string; input?: unknown }
  )[]
  usage?: { input_tokens?: number; output_tokens?: number }
}

/**
 * Translate our generic `ChatMessage[]` into Anthropic's wire format.
 * Handles three cases beyond plain text: vision `ContentPart[]` content
 * (mapped to Anthropic's `image`/`text` blocks), an `assistant` turn with
 * `toolCalls` (mapped to `tool_use` blocks), and a `tool` turn (Anthropic
 * has no `tool` role — its result comes back as a `user` message containing
 * a `tool_result` block referencing `tool_use_id`).
 */
function toAnthropicMessage(m: ChatMessage): AnthropicWireMessage {
  if (m.role === 'tool') {
    return {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: m.toolCallId ?? '',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        },
      ],
    }
  }

  if (m.toolCalls && m.toolCalls.length > 0) {
    const blocks: AnthropicContentBlock[] = []
    if (typeof m.content === 'string' && m.content.trim()) {
      blocks.push({ type: 'text', text: m.content })
    }
    for (const call of m.toolCalls) {
      blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.arguments })
    }
    return { role: 'assistant', content: blocks }
  }

  if (typeof m.content === 'string') {
    return { role: m.role as 'user' | 'assistant', content: m.content }
  }

  const blocks: AnthropicContentBlock[] = m.content.map((part) =>
    part.type === 'text' ? { type: 'text', text: part.text } : toAnthropicImageSource(part.url),
  )
  return { role: m.role as 'user' | 'assistant', content: blocks }
}

/**
 * Anthropic's Messages API requires strictly alternating roles that
 * begin with `user`. When no tool-calling turns are present, merge
 * consecutive same-role turns first (matches the original text-only
 * behavior exactly). Tool/tool-result turns are never merged — each must
 * stay its own turn or the tool_use/tool_result pairing breaks — so once
 * any are present, the transcript is passed through as-is. Either way,
 * leading assistant turns (an agent greeting before the customer said
 * anything) are dropped so the transcript always starts on the customer,
 * guaranteeing a valid, non-empty payload.
 */
function normalizeForAnthropic(messages: ChatMessage[]): AnthropicWireMessage[] {
  const hasToolTurns = messages.some((m) => m.role === 'tool' || m.toolCalls)
  const source = hasToolTurns ? messages : mergeConsecutive(messages)
  const trimmed = [...source]
  while (trimmed.length > 0 && trimmed[0].role === 'assistant') {
    trimmed.shift()
  }
  if (trimmed.length === 0) {
    return [{ role: 'user', content: '(The customer has not sent a message yet.)' }]
  }
  return trimmed.map(toAnthropicMessage)
}

function toAnthropicTools(tools: ProviderArgs['tools']) {
  if (!tools || tools.length === 0) return undefined
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }))
}

/**
 * Call Anthropic's Messages endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`), or `toolCalls` when the model requested tools
 * instead of replying.
 */
export async function generateAnthropic(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs, tools } = args

  let res: Response
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        system: systemPrompt,
        max_tokens: MAX_OUTPUT_TOKENS,
        messages: normalizeForAnthropic(messages),
        ...(toAnthropicTools(tools) ? { tools: toAnthropicTools(tools) } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('Anthropic', res)
  }

  const data = (await res.json().catch(() => null)) as AnthropicResponse | null
  const blocks = data?.content ?? []

  const toolCalls: ToolCall[] = blocks
    .filter(
      (b): b is { type: 'tool_use'; id?: string; name?: string; input?: unknown } =>
        b.type === 'tool_use',
    )
    .map((b) => ({ id: b.id ?? '', name: b.name ?? '', arguments: b.input }))

  const text = blocks
    .filter((b): b is { type: 'text'; text?: string } => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text ?? '')
    .join('')
    .trim()

  const usage = normalizeUsage({
    prompt: data?.usage?.input_tokens,
    completion: data?.usage?.output_tokens,
  })

  if (toolCalls.length > 0) {
    return { text, usage, toolCalls }
  }

  if (!text) {
    throw new AiError('Anthropic returned an empty response.', {
      code: 'empty_response',
    })
  }
  return { text, usage }
}
