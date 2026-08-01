/**
 * evolution-api client — the "unofficial" self-hosted WhatsApp provider
 * (evolution-api wraps Baileys, pairs via QR-code scan, no Meta Business
 * verification needed).
 *
 * v1 scope: create an instance, poll connection state / QR code, send
 * plain text. Media, templates, reactions, and interactive messages have
 * no evolution-api equivalent used here yet — `sendMedia` throws
 * `UnsupportedOperationError` until a v2 pass wires it up.
 *
 * Endpoint shapes follow evolution-api's generic REST surface
 * (https://doc.evolution-api.com) but this file makes no assumption
 * about a specific evolution-api version being reachable — it's fine
 * for `baseUrl` to point at nothing yet in local dev; callers surface
 * fetch failures as normal errors rather than crashing.
 */

import type { SendMediaArgs, SendResult, SendTextArgs, WhatsAppProvider } from './provider'
import { UnsupportedOperationError } from './provider'

export interface EvolutionCredentials {
  /** evolution-api server URL, e.g. http://localhost:8080 (no trailing slash). */
  baseUrl: string
  apiKey: string
  instanceName: string
}

export type EvolutionConnectionState = 'open' | 'connecting' | 'close'

export interface EvolutionQrCode {
  /** Base64 PNG (data-url or raw base64, provider-dependent) or an ASCII/raw QR payload. */
  qr: string
  expiresAt: Date
}

function headers(apiKey: string): Record<string, string> {
  return {
    apikey: apiKey,
    'Content-Type': 'application/json',
  }
}

async function throwEvolutionError(response: Response, fallback: string): Promise<never> {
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
 * Creates a new evolution-api instance. Deliberately does NOT bundle
 * webhook config into this call — a working reference implementation
 * (cross-checked against a live evolution-api instance) always does
 * instance creation and webhook registration as two separate calls;
 * bundling risks silently being ignored on evolution-api versions/
 * configs that don't support a `webhook` key on `/instance/create`.
 * Call `setWebhook` right after this.
 */
export async function createInstance(creds: EvolutionCredentials): Promise<void> {
  const { baseUrl, apiKey, instanceName } = creds
  const response = await fetch(`${baseUrl}/instance/create`, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({ instanceName, qrcode: true, integration: 'WHATSAPP-BAILEYS' }),
  })
  if (!response.ok) {
    await throwEvolutionError(response, `evolution-api instance/create failed: ${response.status}`)
  }
}

/**
 * Points an existing instance's webhook at our per-connection inbound
 * route. Confirmed shape: `POST /webhook/set/{instance}`.
 */
export async function setWebhook(creds: EvolutionCredentials, webhookUrl: string): Promise<void> {
  const { baseUrl, apiKey, instanceName } = creds
  const response = await fetch(`${baseUrl}/webhook/set/${instanceName}`, {
    method: 'POST',
    headers: headers(apiKey),
    body: JSON.stringify({
      webhook: {
        enabled: true,
        url: webhookUrl,
        events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
        byEvents: false,
        base64: false,
      },
    }),
  })
  if (!response.ok) {
    await throwEvolutionError(response, `evolution-api webhook/set failed: ${response.status}`)
  }
}

/** Polls the instance's current pairing/connection state. */
export async function getConnectionState(
  creds: EvolutionCredentials,
): Promise<EvolutionConnectionState> {
  const { baseUrl, apiKey, instanceName } = creds
  const response = await fetch(`${baseUrl}/instance/connectionState/${instanceName}`, {
    headers: headers(apiKey),
  })
  if (!response.ok) {
    await throwEvolutionError(response, `evolution-api connectionState failed: ${response.status}`)
  }
  const data = (await response.json()) as { instance?: { state?: EvolutionConnectionState } }
  return data.instance?.state ?? 'close'
}

/**
 * Fetches the current pairing QR code. Returns null once the instance
 * is already connected (no QR to show). Baileys QR codes expire in
 * roughly 60 seconds — the caller persists `expiresAt` and the settings
 * UI polls/refetches past that point.
 */
export async function fetchQrCode(creds: EvolutionCredentials): Promise<EvolutionQrCode | null> {
  const { baseUrl, apiKey, instanceName } = creds
  const response = await fetch(`${baseUrl}/instance/connect/${instanceName}`, {
    headers: headers(apiKey),
  })
  if (!response.ok) {
    await throwEvolutionError(response, `evolution-api connect failed: ${response.status}`)
  }
  const data = (await response.json()) as { base64?: string; qrcode?: { base64?: string } }
  const qr = data.base64 ?? data.qrcode?.base64
  if (!qr) return null
  return { qr, expiresAt: new Date(Date.now() + 60_000) }
}

export function createEvolutionProvider(creds: EvolutionCredentials): WhatsAppProvider {
  const { baseUrl, apiKey, instanceName } = creds

  return {
    async sendText({ to, text }: SendTextArgs): Promise<SendResult> {
      const response = await fetch(`${baseUrl}/message/sendText/${instanceName}`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({ number: to, text }),
      })
      if (!response.ok) {
        await throwEvolutionError(response, `evolution-api sendText failed: ${response.status}`)
      }
      const data = (await response.json()) as { key?: { id?: string } }
      if (!data.key?.id) throw new Error('evolution-api sendText returned no message id')
      return { providerMessageId: data.key.id }
    },

    async sendMedia(_args: SendMediaArgs): Promise<SendResult> {
      throw new UnsupportedOperationError('sendMedia', 'evolution')
    },
  }
}
