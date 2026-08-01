// ============================================================
// Shared types for the AI reply assistant (bring-your-own-key).
//
// One small provider-agnostic surface so the inbox draft route and the
// inbound auto-reply bot both talk to `generateReply` without caring
// whether the account is on OpenAI or Anthropic.
// ============================================================

import { OPENAI_COMPATIBLE_PROVIDERS, type OpenAiCompatibleProvider } from './providers/registry'

export type AiProvider = OpenAiCompatibleProvider | 'anthropic'

/** Every valid `AiProvider` value — the OpenAI-compatible registry plus Anthropic. */
export const ALL_AI_PROVIDERS: AiProvider[] = [
  ...(Object.keys(OPENAI_COMPATIBLE_PROVIDERS) as OpenAiCompatibleProvider[]),
  'anthropic',
]

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (ALL_AI_PROVIDERS as string[]).includes(value)
}

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  provider: AiProvider
  model: string
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional OpenAI-compatible key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null

  // ------------------------------------------------------------
  // E-commerce AI-agent tool-calling capability flags (migration 040).
  // Each gates a group of tools in `tools/registry.ts`'s
  // `buildToolsForAgent` — all default false, so an upgraded account's
  // behavior is unchanged until the owner opts in via Settings.
  // ------------------------------------------------------------
  sendProductCardEnabled: boolean
  sendCollectionEnabled: boolean
  imageProductMatchEnabled: boolean
  placeOrderEnabled: boolean
  complaintHandlingEnabled: boolean
  deliveryStatusLookupEnabled: boolean
  /** Field names the `place_order` tool's `fields` argument must use —
   *  dashboard-editable, default `["Name","Phone","Address","Product",
   *  "Quantity"]`. */
  orderFields: string[]
}

/** One piece of a multi-part message — plain text or an image (vision input). */
export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; url: string }

/** A JSON-Schema function definition, in the shape both provider families
 *  accept (OpenAI's `function.parameters` / Anthropic's `input_schema`). */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/** One tool invocation the model asked for. `arguments` is the parsed JSON
 *  the model produced for that tool's `parameters` schema. */
export interface ToolCall {
  id: string
  name: string
  arguments: unknown
}

/**
 * A single conversation turn. Covers plain text/vision turns AND the tool-
 * calling turns the agentic loop (`agent-loop.ts`) appends — an `assistant`
 * turn that requested tools carries `toolCalls` (content may be empty), and
 * each tool's result comes back as its own `role: 'tool'` turn referencing
 * `toolCallId`. Each provider adapter translates this generic shape into
 * its own wire format (OpenAI's `tool_calls`/`role:'tool'` vs Anthropic's
 * `tool_use`/`tool_result` content blocks) — callers never need to know
 * which provider is in play.
 */
export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool'
  content: string | ContentPart[]
  /** Present on an `assistant` turn that requested tool calls. */
  toolCalls?: ToolCall[]
  /** Present on a `tool` turn — which call this result answers. */
  toolCallId?: string
}

/** Plain text of a message's content — joins any `text` parts when it's a
 *  `ContentPart[]` (vision turn), ignoring images. Every caller that only
 *  cares about text (handoff summaries, knowledge-base query text, etc.)
 *  should go through this rather than assuming `content` is a string. */
export function textOf(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content
  return content
    .filter((p): p is Extract<ContentPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
}

/**
 * Token counts for one provider call, normalized across OpenAI
 * (`prompt`/`completion`) and Anthropic (`input`/`output`). Null when
 * the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. When
 *  the model asked to call tools instead of replying, `toolCalls` is set and
 *  `text` is whatever partial text accompanied the request (often empty). */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
  toolCalls?: ToolCall[]
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. Empty when
   *  `toolCalls` is set — the agentic loop hasn't produced final text yet. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
  /** Set instead of a final `text` when the model requested tool calls. */
  toolCalls?: ToolCall[]
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
