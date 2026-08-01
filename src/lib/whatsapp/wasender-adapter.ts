/**
 * WaSenderAPI client — a hosted, subscription-based WhatsApp API
 * service (wraps Baileys) offered as a third "unofficial" provider
 * alongside evolution-api. Unlike evolution-api, WaSenderAPI is not
 * self-hosted by the account owner — it's a SaaS you subscribe to at
 * wasenderapi.com, so `base_url` defaults to their hosted API.
 *
 * IMPORTANT — corrected against a working reference implementation
 * (a sibling project's `business_profile/wasender_api.py`, running
 * against a live WaSenderAPI account): WaSenderAPI has **no API for
 * session creation, QR-code pairing, or webhook registration**. All
 * three are done entirely through WaSenderAPI's own web dashboard —
 * the user connects their WhatsApp number there (scanning a QR on
 * WaSenderAPI's site, not ours) and pastes our webhook URL into their
 * session's webhook settings by hand. An earlier version of this file
 * invented `/whatsapp-sessions`, `/whatsapp-sessions/{id}/qrcode`, and
 * `/whatsapp-sessions/{id}/connect` endpoints that do not exist — do
 * not resurrect them. The connect flow this adapter supports is:
 * "paste your already-connected session's Bearer token here."
 *
 * Confirmed shapes (cross-checked against the reference implementation,
 * which itself cites doc URLs per endpoint):
 *   - Auth: `Authorization: Bearer <token>` — one token IS one already-
 *     paired session; there is no separate "instance name" to manage.
 *   - GET /status → `{ status: 'connected' | ... }` — status of the
 *     session owned by the Bearer token.
 *   - POST /messages/read  { key: { id, remoteJid, fromMe } } — mark
 *     read. https://wasenderapi.com/api-docs/messages/mark-message-as-read
 *   - POST /send-presence-update  { jid, type, delayMs? } — typing
 *     indicator. https://wasenderapi.com/api-docs/sessions/send-presence-update
 *   - POST /send-message  { to, text } → { success, data: { msgId, jid, status } }
 *     — endpoint/body shape per docs, marked unverified in the reference
 *     implementation too (not just here); treat as best-effort.
 *   - POST /send-message with a type-specific URL field instead of
 *     `text` for media (`imageUrl` | `videoUrl` | `audioUrl` |
 *     `documentUrl`, plus optional `text` as the caption) — same
 *     unverified-but-documented status as sendText.
 *   - Webhook payload for an inbound personal-chat text message:
 *       { event: "messages-personal.received", timestamp,
 *         data: { messages: { key: { id, fromMe, remoteJid }, messageBody, message: { conversation } } } }
 *     No signature/secret header is documented, so — same as
 *     evolution-adapter.ts — the webhook route authenticates via a
 *     per-connection secret in the URL path instead.
 */

import type { SendMediaArgs, SendResult, SendTextArgs, WhatsAppProvider } from './provider'
import { UnsupportedOperationError } from './provider'

export const WASENDER_DEFAULT_BASE_URL = 'https://www.wasenderapi.com/api'

export interface WasenderCredentials {
  /** Defaults to WASENDER_DEFAULT_BASE_URL when not set (self-hosted/whitelabel override only). */
  baseUrl?: string
  apiKey: string
}

export type WasenderStatus = 'connected' | 'disconnected' | string

function resolveBaseUrl(creds: { baseUrl?: string }): string {
  return creds.baseUrl || WASENDER_DEFAULT_BASE_URL
}

function headers(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
}

async function throwWasenderError(response: Response, fallback: string): Promise<never> {
  let message = fallback
  try {
    const data = (await response.json()) as { message?: string; error?: string }
    message = data.message ?? data.error ?? fallback
  } catch {
    // response body wasn't JSON — keep the fallback
  }
  throw new Error(message)
}

/**
 * Checks whether the session behind this Bearer token is connected.
 * This is the ONLY "is it paired" signal WaSenderAPI exposes via API —
 * there is no QR endpoint to poll instead.
 */
export async function getStatus(creds: WasenderCredentials): Promise<WasenderStatus> {
  const baseUrl = resolveBaseUrl(creds)
  const response = await fetch(`${baseUrl}/status`, { headers: headers(creds.apiKey) })
  if (!response.ok) {
    await throwWasenderError(response, `WaSenderAPI status check failed: ${response.status}`)
  }
  const data = (await response.json()) as { status?: string }
  return data.status ?? 'disconnected'
}

export function createWasenderProvider(creds: WasenderCredentials): WhatsAppProvider {
  const baseUrl = resolveBaseUrl(creds)

  return {
    async sendText({ to, text }: SendTextArgs): Promise<SendResult> {
      const response = await fetch(`${baseUrl}/send-message`, {
        method: 'POST',
        headers: headers(creds.apiKey),
        body: JSON.stringify({ to, text }),
      })
      if (!response.ok) {
        await throwWasenderError(response, `WaSenderAPI send-message failed: ${response.status}`)
      }
      const data = (await response.json()) as { success?: boolean; data?: { msgId?: string | number } }
      if (data.data?.msgId === undefined) {
        throw new Error('WaSenderAPI send-message returned no message id')
      }
      return { providerMessageId: String(data.data.msgId) }
    },

    async sendMedia(_args: SendMediaArgs): Promise<SendResult> {
      // v1 stub: same reasoning as evolution-adapter.ts — the field
      // shape (imageUrl/videoUrl/audioUrl/documentUrl + text caption on
      // /send-message) is documented but unverified against a live
      // account. Land this once confirmed rather than guessing wrong.
      throw new UnsupportedOperationError('sendMedia', 'wasender')
    },
  }
}
