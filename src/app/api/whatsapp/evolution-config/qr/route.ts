import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { fetchQrCode, getConnectionState } from '@/lib/whatsapp/evolution-adapter'

/**
 * GET /api/whatsapp/evolution-config/qr
 *
 * Polled by the settings UI while status is `qr_pending`. Fetches the
 * current QR from evolution-api, persists it (so a page refresh mid-scan
 * doesn't lose it before the next poll), and returns it. Also
 * opportunistically syncs `status` from the live connection state, since
 * a scan can complete between the settings page's own polls and this is
 * the endpoint already talking to evolution-api.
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
      .select('base_url, api_key, instance_name, status')
      .eq('account_id', accountId)
      .eq('provider', 'evolution')
      .maybeSingle()

    if (configError || !config) {
      return NextResponse.json({ error: 'Evolution connection not configured' }, { status: 400 })
    }

    if (config.status === 'connected') {
      return NextResponse.json({ status: 'connected', qr: null })
    }

    const creds = {
      baseUrl: config.base_url,
      apiKey: decrypt(config.api_key),
      instanceName: config.instance_name,
    }

    const state = await getConnectionState(creds)
    if (state === 'open') {
      await supabase
        .from('whatsapp_config')
        .update({ status: 'connected', connected_at: new Date().toISOString(), qr_code: null, qr_expires_at: null })
        .eq('account_id', accountId)
        .eq('provider', 'evolution')
      return NextResponse.json({ status: 'connected', qr: null })
    }

    const qr = await fetchQrCode(creds)
    if (!qr) {
      return NextResponse.json({ status: 'qr_pending', qr: null })
    }

    await supabase
      .from('whatsapp_config')
      .update({ qr_code: qr.qr, qr_expires_at: qr.expiresAt.toISOString(), status: 'qr_pending' })
      .eq('account_id', accountId)
      .eq('provider', 'evolution')

    return NextResponse.json({ status: 'qr_pending', qr: qr.qr, expires_at: qr.expiresAt.toISOString() })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Error in evolution-config/qr GET:', message)
    return NextResponse.json({ error: `Failed to fetch QR: ${message}` }, { status: 502 })
  }
}
