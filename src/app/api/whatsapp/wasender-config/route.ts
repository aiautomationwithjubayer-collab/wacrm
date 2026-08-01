import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { encrypt } from '@/lib/whatsapp/encryption'
import { getStatus } from '@/lib/whatsapp/wasender-adapter'

/** See config/route.ts and evolution-config/route.ts for the shared rationale. */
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
 * GET /api/whatsapp/wasender-config
 *
 * WaSenderAPI has no API for QR pairing or webhook registration — both
 * happen on the user's WaSenderAPI dashboard. This route's job is to
 * report whether the pasted token's session is connected (via
 * `getStatus`, called from the /qr sibling route which — despite the
 * path, kept for symmetry with evolution-config/qr — is really a
 * status-check endpoint here) and to hand back the exact webhook
 * URL + secret the user needs to paste into their WaSenderAPI session's
 * webhook settings.
 */
export async function GET(request: Request) {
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
      .select('base_url, status, webhook_secret')
      .eq('account_id', accountId)
      .eq('provider', 'wasender')
      .maybeSingle()

    if (configError) {
      console.error('Error fetching wasender whatsapp_config:', configError)
      return NextResponse.json(
        { connected: false, reason: 'db_error', message: 'Failed to fetch configuration' },
        { status: 200 },
      )
    }

    if (!config) {
      return NextResponse.json({ connected: false, reason: 'no_config' }, { status: 200 })
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
    return NextResponse.json({
      connected: config.status === 'connected',
      reason: config.status === 'connected' ? undefined : config.status,
      base_url: config.base_url,
      webhook_url: `${siteUrl}/api/whatsapp/webhook/wasender/${config.webhook_secret}`,
    })
  } catch (error) {
    console.error('Error in wasender-config GET:', error)
    return NextResponse.json({ connected: false, reason: 'unknown' }, { status: 500 })
  }
}

/**
 * POST /api/whatsapp/wasender-config
 *
 * Saves the account's WaSenderAPI Bearer token and generates a
 * per-connection webhook secret. Does NOT call any session/QR/webhook
 * setup API — none exists. The user must separately paste the returned
 * webhook URL + secret into their WaSenderAPI dashboard by hand;
 * status flips to `connected` once the /qr (status) route confirms it
 * via `getStatus`, or once WaSenderAPI's webhook starts delivering
 * events (the webhook route also flips status on the first inbound
 * event it accepts, as a fallback for accounts that never poll).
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
    const { api_key, base_url } = body

    if (!api_key) {
      return NextResponse.json({ error: 'api_key is required' }, { status: 400 })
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
      .eq('provider', 'wasender')
      .maybeSingle()

    const webhookSecret = existing?.webhook_secret || crypto.randomUUID()

    // Verify the token against WaSenderAPI up front so a typo'd key
    // surfaces immediately instead of only on the first webhook poll.
    let statusError: string | null = null
    try {
      await getStatus({ apiKey: api_key, baseUrl: base_url || undefined })
    } catch (err) {
      statusError = err instanceof Error ? err.message : 'Unknown WaSenderAPI error'
      console.warn('WaSenderAPI status check failed on save (non-fatal):', statusError)
    }

    const baseRow = {
      base_url: base_url || null,
      api_key: encryptedApiKey,
      instance_name: 'wasender', // no real instance concept — token IS the session
      webhook_secret: webhookSecret,
      status: 'disconnected' as const,
      last_registration_error: statusError,
      updated_at: new Date().toISOString(),
    }

    if (existing) {
      const { error: updateError } = await supabase
        .from('whatsapp_config')
        .update(baseRow)
        .eq('account_id', accountId)
        .eq('provider', 'wasender')
      if (updateError) {
        console.error('Error updating wasender whatsapp_config:', updateError)
        return NextResponse.json({ error: 'Failed to update configuration' }, { status: 500 })
      }
    } else {
      const { error: insertError } = await supabase.from('whatsapp_config').insert({
        account_id: accountId,
        user_id: user.id,
        provider: 'wasender',
        ...baseRow,
      })
      if (insertError) {
        console.error('Error inserting wasender whatsapp_config:', insertError)
        return NextResponse.json({ error: 'Failed to save configuration' }, { status: 500 })
      }
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
    return NextResponse.json({
      success: true,
      saved: true,
      key_verification_error: statusError,
      webhook_url: `${siteUrl}/api/whatsapp/webhook/wasender/${webhookSecret}`,
    })
  } catch (error) {
    console.error('Error in wasender-config POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/** DELETE /api/whatsapp/wasender-config — removes the account's WaSenderAPI connection row. */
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
      .eq('provider', 'wasender')

    if (deleteError) {
      console.error('Error deleting wasender whatsapp_config:', deleteError)
      return NextResponse.json({ error: 'Failed to delete configuration' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error in wasender-config DELETE:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
