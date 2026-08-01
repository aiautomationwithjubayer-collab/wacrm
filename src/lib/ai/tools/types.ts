import type { SupabaseClient } from '@supabase/supabase-js'
import type { ToolDefinition } from '../types'

/** Everything a tool's `execute()` needs to act within the current
 *  conversation — the same shape `dispatchInboundToAiReply` already has
 *  on hand, threaded through unchanged. */
export interface ToolContext {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  /** Audit/sender-of-record for any row this tool inserts — the
   *  WhatsApp config owner, same convention as the inbound webhook. */
  configOwnerUserId: string
  /** Same key `retrieveKnowledge` uses — null falls back to lexical
   *  (full-text) product search instead of semantic. */
  embeddingsApiKey: string | null
}

/**
 * One callable tool. `execute` returns a plain string — the tool
 * result the model reads back on its next turn (matches the reference
 * design: no structured JSON tool results, some strings carry a fixed
 * sentinel the system prompt instructs the model to relay verbatim
 * rather than paraphrase, e.g. a duplicate-order notice).
 */
export interface Tool {
  definition: ToolDefinition
  execute(args: unknown, ctx: ToolContext): Promise<string>
}

/** Narrow an unknown tool-call argument object to a typed shape,
 *  throwing a clear message (fed back to the model as the tool result,
 *  matching the reference's swallow-and-report behavior) on a
 *  malformed call rather than crashing the turn. */
export function asRecord(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object') {
    throw new Error('Tool arguments must be a JSON object')
  }
  return args as Record<string, unknown>
}

export function requireString(rec: Record<string, unknown>, key: string): string {
  const v = rec[key]
  if (typeof v !== 'string' || !v.trim()) {
    throw new Error(`"${key}" is required and must be a non-empty string`)
  }
  return v.trim()
}

export function optionalString(rec: Record<string, unknown>, key: string): string | undefined {
  const v = rec[key]
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}
