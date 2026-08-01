import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { encrypt } from '@/lib/whatsapp/encryption'
import { createInstance, setWebhook } from '@/lib/whatsapp/evolution-adapter'

/**
 * Mirrors `config/route.ts`'s GET/POST/DELETE shape, but for the
 * evolution (self-hosted, QR-code) provider. See that file for the
 * `resolveAccountId` rationale — duplicated here rather than shared
 * because the two routes' response shapes diverge (phone_info vs
 * instance/QR state) enough that a shared helper would need its own
 * branching anyway.
 */
async function resolveAccountId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('account_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data?.account_id) return null
  return data.account_id as string
}

/**
 * GET /api/whatsapp/evolution-config
 *
 * Response shape:
 *   { connected: false, reason: 'no_config' }
 *   { connected: false, reason: 'qr_pending', instance_name }
 *   { connected: true, instance_name }
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { connected: false, reason: 'no_account', message: 'Your profile is not linked to an account.' },
        { status: 200 },
      )
    }

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('instance_name, base_url, status')
      .eq('account_id', accountId)
      .eq('provider', 'evolution')
      .maybeSingle()

    if (configError) {
      console.error('Error fetching evolution whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: 'Failed to fetch configuration' },
        { status: 200 },
      )
    }

    if (!config) {
      return NextResponse.json({ connected: false, reason: 'no_config' }, { status: 200 })
    }

    return NextResponse.json({
      connected: config.status === 'connected',
      reason: config.status === 'connected' ? undefined : config.status,
      instance_name: config.instance_name,
      base_url: config.base_url,
    })
  } catch (error) {
    console.error('Error in evolution-config GET:', error)
    return NextResponse.json({ connected: false, reason: 'unknown' }, { status: 500 })
  }
}

/**
 * POST /api/whatsapp/evolution-config
 *
 * Saves (or updates) the evolution connection for the caller's account,
 * generates a fresh per-connection webhook secret, and calls
 * `createInstance` to register the instance + webhook with the
 * evolution-api server. Sets status to `qr_pending` regardless of
 * whether `createInstance` reaches a live server — local dev may point
 * `base_url` at nothing yet, and the settings UI's QR poll surfaces
 * the real connectivity failure without blocking the save.
 */
export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    const body = await request.json()
    const { base_url, api_key, instance_name } = body

    if (!base_url || !api_key || !instance_name) {
      return NextResponse.json(
        { error: 'base_url, api_key, and instance_name are required' },
        { status: 400 },
      )
    }

    let encryptedApiKey: string
    try {
      encryptedApiKey = encrypt(api_key)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown encryption error'
      console.error('Encryption failed:', message)
      return NextResponse.json(
        {
          error:
            'Failed to encrypt API key. Check that ENCRYPTION_KEY is a valid 64-character hex string.',
        },
        { status: 500 },
      )
    }

    const { data: existing } = await supabase
      .from('whatsapp_config')
      .select('id, webhook_secret')
      .eq('account_id', accountId)
      .eq('provider', 'evolution')
      .maybeSingle()

    const webhookSecret = existing?.webhook_secret || crypto.randomUUID()
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
    const webhookUrl = `${siteUrl}/api/whatsapp/webhook/evolution/${webhookSecret}`

    let creationError: string | null = null
    try {
      const creds = { baseUrl: base_url, apiKey: api_key, instanceName: instance_name }
      await createInstance(creds)
      await setWebhook(creds, webhookUrl)
    } catch (err) {
      // Non-fatal: still save the row (so the user doesn't lose their
      // input) and surface the connection error via the QR endpoint /
      // status poll instead of failing the save outright.
      creationError = err instanceof Error ? err.message : 'Unknown evolution-api error'
      console.warn('evolution-api instance/webhook setup failed (non-fatal):', creationError)
    }

    const baseRow = {
      base_url,
      api_key: encryptedApiKey,
      instance_name,
      webhook_secret: webhookSecret,
      status: 'qr_pending' as const,
      last_registration_error: creationError,
      updated_at: new Date().toISOString(),
    }

    if (existing) {
      const { error: updateError } = await supabase
        .from('whatsapp_config')
        .update(baseRow)
        .eq('account_id', accountId)
        .eq('provider', 'evolution')
      if (updateError) {
        console.error('Error updating evolution whatsapp_config:', updateError)
        return NextResponse.json({ error: 'Failed to update configuration' }, { status: 500 })
      }
    } else {
      const { error: insertError } = await supabase.from('whatsapp_config').insert({
        account_id: accountId,
        user_id: user.id,
        provider: 'evolution',
        ...baseRow,
      })
      if (insertError) {
        console.error('Error inserting evolution whatsapp_config:', insertError)
        return NextResponse.json({ error: 'Failed to save configuration' }, { status: 500 })
      }
    }

    return NextResponse.json({
      success: true,
      saved: true,
      instance_creation_error: creationError,
    })
  } catch (error) {
    console.error('Error in evolution-config POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/whatsapp/evolution-config
 *
 * Removes the account's evolution connection row. Mirrors the Meta
 * config's "Reset Configuration" behavior.
 */
export async function DELETE() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const accountId = await resolveAccountId(supabase, user.id)
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('account_id', accountId)
      .eq('provider', 'evolution')

    if (deleteError) {
      console.error('Error deleting evolution whatsapp_config:', deleteError)
      return NextResponse.json({ error: 'Failed to delete configuration' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in evolution-config DELETE:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
