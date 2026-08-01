import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { processInboundEvent } from '@/lib/whatsapp/inbound-processor'
import type { InboundEvent } from '@/lib/whatsapp/provider'

// Same ack-fast-then-process reasoning as the Meta and evolution
// webhook routes.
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

// Confirmed shape (wasenderapi.com/api-docs/webhooks/webhook-personal-message-received):
//   { event: "messages-personal.received", timestamp,
//     data: { messages: { key: { id, fromMe, remoteJid, ... }, messageBody, message: { conversation } } } }
// Session/connection status events aren't documented with an exact
// shape in the excerpts available; `session.status` below is a
// best-effort guess at the event name, guarded so an unrecognized
// event is simply ignored rather than crashing the route.
interface WasenderWebhookBody {
  event?: string
  timestamp?: number
  data?: {
    messages?: {
      key?: { id?: string; fromMe?: boolean; remoteJid?: string }
      messageBody?: string
      message?: { conversation?: string }
      pushName?: string
    }
    status?: 'connected' | 'connecting' | 'disconnected'
  }
}

function extractInboundEvent(body: WasenderWebhookBody): InboundEvent | null {
  const msg = body.data?.messages
  const key = msg?.key
  if (!msg || !key?.remoteJid || key.fromMe) return null

  const fromPhone = key.remoteJid.split('@')[0]
  const text = msg.messageBody ?? msg.message?.conversation
  if (typeof text !== 'string') {
    return {
      providerMessageId: key.id ?? crypto.randomUUID(),
      fromPhone,
      fromName: msg.pushName,
      timestamp: body.timestamp ?? Math.floor(Date.now() / 1000),
      type: 'unsupported',
    }
  }

  return {
    providerMessageId: key.id ?? crypto.randomUUID(),
    fromPhone,
    fromName: msg.pushName,
    timestamp: body.timestamp ?? Math.floor(Date.now() / 1000),
    type: 'text',
    text,
  }
}

async function handleStatusEvent(webhookSecret: string, status: string | undefined) {
  if (!status) return
  const mapped = status === 'connected' ? 'connected' : status === 'connecting' ? 'qr_pending' : 'disconnected'
  const update: Record<string, unknown> = { status: mapped }
  if (mapped === 'connected') {
    update.connected_at = new Date().toISOString()
    update.qr_code = null
    update.qr_expires_at = null
  }
  const { error } = await supabaseAdmin()
    .from('whatsapp_config')
    .update(update)
    .eq('provider', 'wasender')
    .eq('webhook_secret', webhookSecret)
  if (error) {
    console.error('[wasender webhook] failed to update connection status:', error.message)
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ webhookSecret: string }> }
) {
  const { webhookSecret } = await params

  let body: WasenderWebhookBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { data: config, error: configError } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('account_id, user_id')
    .eq('provider', 'wasender')
    .eq('webhook_secret', webhookSecret)
    .maybeSingle()

  if (configError || !config) {
    console.warn('[wasender webhook] unknown webhook secret, rejecting')
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  after(async () => {
    try {
      if (body.data?.status) {
        await handleStatusEvent(webhookSecret, body.data.status)
        return
      }
      if (body.event === 'messages-personal.received' || body.event === 'messages.received') {
        const event = extractInboundEvent(body)
        if (event) {
          await processInboundEvent(event, config.account_id, config.user_id)
        }
      }
    } catch (error) {
      console.error('[wasender webhook] error processing event:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}
