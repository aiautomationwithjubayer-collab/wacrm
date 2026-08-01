/**
 * Provider-agnostic WhatsApp send/receive shapes.
 *
 * Deliberately minimal: only send-text and send-media are modeled as a
 * shared interface. Everything Meta-only (templates, reactions,
 * interactive buttons/lists, phone registration) has no equivalent on
 * self-hosted providers like evolution-api, so those stay accessed by
 * importing `meta-api.ts` directly at call sites that already know
 * they're Meta-specific — forcing them through this interface would just
 * mean every implementation but Meta's throws `UnsupportedOperationError`.
 */

export interface SendResult {
  providerMessageId: string
}

export interface SendTextArgs {
  /** E.164 phone number. */
  to: string
  text: string
}

export type MediaKind = 'image' | 'video' | 'document' | 'audio'

export interface SendMediaArgs {
  to: string
  mediaKind: MediaKind
  /** Publicly fetchable URL — both Meta and evolution-api require this. */
  mediaUrl: string
  caption?: string
}

export interface WhatsAppProvider {
  sendText(args: SendTextArgs): Promise<SendResult>
  sendMedia(args: SendMediaArgs): Promise<SendResult>
}

/**
 * Generic shape the webhook layer normalizes every provider's payload
 * into, before handing off to the shared find-or-create + insert
 * pipeline (see `inbound-processor.ts`). Meta-only fields (reactions,
 * interactive replies, per-content-type metadata) stay in the Meta
 * webhook route's own parsing — they never need to round-trip through
 * this shape.
 */
export interface InboundEvent {
  providerMessageId: string
  /** Raw phone as reported by the provider; normalized by the caller. */
  fromPhone: string
  fromName?: string
  /** Unix seconds. */
  timestamp: number
  type: 'text' | 'image' | 'video' | 'document' | 'audio' | 'location' | 'unsupported'
  text?: string
  /** Provider-specific media id, resolved to a URL by that provider's adapter. */
  mediaId?: string
  mediaCaption?: string
}

/**
 * Thrown by a provider implementation for capabilities it doesn't
 * support (e.g. evolution's `sendMedia` in v1). Callers already have
 * try/catch around sends and map errors to responses, so this degrades
 * gracefully instead of needing per-provider `if` branches at every
 * call site.
 */
export class UnsupportedOperationError extends Error {
  constructor(
    public operation: string,
    public provider: string,
  ) {
    super(`${operation} is not supported by provider ${provider}`)
    this.name = 'UnsupportedOperationError'
  }
}
