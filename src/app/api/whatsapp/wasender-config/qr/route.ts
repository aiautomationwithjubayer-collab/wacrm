import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getStatus } from '@/lib/whatsapp/wasender-adapter'

/**
 * GET /api/whatsapp/wasender-config/qr
 *
 * Despite the path (kept for symmetry with evolution-config/qr, and so
 * the settings UI's shared polling hook can treat both providers the
 * same way), this is a STATUS-check endpoint, not a QR endpoint —
 * WaSenderAPI has no QR API. Polled by the settings UI after the user
 * has (manually, on WaSenderAPI's own dashboard) connected their
 * number and pasted the webhook URL; this just confirms via
 * `getStatus` and flips our stored status once it reports connected.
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()
    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json({ error: 'Your profile is not linked to an account.' }, { status: 403 })
    }

    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('base_url, api_key, status')
      .eq('account_id', accountId)
      .eq('provider', 'wasender')
      .maybeSingle()

    if (configError || !config) {
      return NextResponse.json({ error: 'WaSenderAPI connection not configured' }, { status: 400 })
    }

    if (config.status === 'connected') {
      return NextResponse.json({ status: 'connected', qr: null })
    }

    const wasenderStatus = await getStatus({
      baseUrl: config.base_url || undefined,
      apiKey: decrypt(config.api_key),
    })

    if (wasenderStatus === 'connected') {
      await supabase
        .from('whatsapp_config')
        .update({ status: 'connected', connected_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .eq('provider', 'wasender')
      return NextResponse.json({ status: 'connected', qr: null })
    }

    return NextResponse.json({ status: 'disconnected', qr: null })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Error in wasender-config/qr GET:', message)
    return NextResponse.json({ error: `Failed to check status: ${message}` }, { status: 502 })
  }
}
