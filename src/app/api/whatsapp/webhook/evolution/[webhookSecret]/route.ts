import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { processInboundEvent } from '@/lib/whatsapp/inbound-processor'
import type { InboundEvent } from '@/lib/whatsapp/provider'

// Same reasoning as the Meta webhook route's `maxDuration`/`after()` use:
// ack evolution-api fast, do the DB fan-out in a callback the runtime
// keeps alive past the response.
export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

// Generic shape of evolution-api's webhook POST body. Both a
// `messages.upsert` (inbound message) and a `connection.update` (QR/pairing
// state change) event land on the same URL, distinguished by `event`.
interface EvolutionWebhookBody {
  event?: string
  instance?: string
  data?: {
    // messages.upsert
    key?: { remoteJid?: string; fromMe?: boolean; id?: string }
    pushName?: string
    message?: {
      conversation?: string
      extendedTextMessage?: { text?: string }
      imageMessage?: { caption?: string }
      videoMessage?: { caption?: string }
      documentMessage?: { caption?: string; fileName?: string }
      audioMessage?: unknown
      locationMessage?: unknown
    }
    messageTimestamp?: number | string
    // connection.update
    state?: 'open' | 'connecting' | 'close'
  }
}

function extractInboundEvent(body: EvolutionWebhookBody): InboundEvent | null {
  const data = body.data
  const key = data?.key
  // Skip messages we sent ourselves (evolution echoes outbound sends
  // through the same upsert event) and anything with no remote sender.
  if (!data || !key?.remoteJid || key.fromMe) return null

  const fromPhone = key.remoteJid.split('@')[0]
  const timestamp =
    typeof data.messageTimestamp === 'string'
      ? parseInt(data.messageTimestamp, 10)
      : (data.messageTimestamp ?? Math.floor(Date.now() / 1000))

  const msg = data.message ?? {}
  if (typeof msg.conversation === 'string') {
    return {
      providerMessageId: key.id ?? crypto.randomUUID(),
      fromPhone,
      fromName: data.pushName,
      timestamp,
      type: 'text',
      text: msg.conversation,
    }
  }
  if (msg.extendedTextMessage?.text) {
    return {
      providerMessageId: key.id ?? crypto.randomUUID(),
      fromPhone,
      fromName: data.pushName,
      timestamp,
      type: 'text',
      text: msg.extendedTextMessage.text,
    }
  }

  // v1 scope: only plain text is processed end-to-end (see plan §7).
  // Anything else (image/video/document/audio/location) still creates
  // the contact/conversation/message-shell via 'unsupported' rather than
  // silently dropping the event, but the media itself isn't fetched yet.
  if (
    msg.imageMessage ||
    msg.videoMessage ||
    msg.documentMessage ||
    msg.audioMessage ||
    msg.locationMessage
  ) {
    return {
      providerMessageId: key.id ?? crypto.randomUUID(),
      fromPhone,
      fromName: data.pushName,
      timestamp,
      type: 'unsupported',
    }
  }

  return null
}

async function handleConnectionUpdate(webhookSecret: string, state: string | undefined) {
  if (!state) return
  const status = state === 'open' ? 'connected' : state === 'connecting' ? 'qr_pending' : 'disconnected'
  const update: Record<string, unknown> = { status }
  if (status === 'connected') {
    update.connected_at = new Date().toISOString()
    update.qr_code = null
    update.qr_expires_at = null
  }
  const { error } = await supabaseAdmin()
    .from('whatsapp_config')
    .update(update)
    .eq('provider', 'evolution')
    .eq('webhook_secret', webhookSecret)
  if (error) {
    console.error('[evolution webhook] failed to update connection status:', error.message)
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ webhookSecret: string }> }
) {
  const { webhookSecret } = await params

  let body: EvolutionWebhookBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Resolve the owning account up front — a bad/unknown secret should
  // 404 rather than silently accepting and dropping the event.
  const { data: config, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, user_id')
    .eq('provider', 'evolution')
    .eq('webhook_secret', webhookSecret)
    .maybeSingle()

  if (configError || !config) {
    console.warn('[evolution webhook] unknown webhook secret, rejecting')
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  after(async () => {
    try {
      if (body.event === 'connection.update') {
        await handleConnectionUpdate(webhookSecret, body.data?.state)
        return
      }
      if (body.event === 'messages.upsert') {
        const event = extractInboundEvent(body)
        if (event) {
          await processInboundEvent(event, config.account_id, config.user_id)
        }
      }
    } catch (error) {
      console.error('[evolution webhook] error processing event:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}
