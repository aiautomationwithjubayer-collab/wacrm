import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { encrypt } from '@/lib/whatsapp/encryption'
import { steadfastVerifyCredentials } from '@/lib/courier/steadfast'
import { pathaoVerifyCredentials } from '@/lib/courier/pathao'

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/** GET /api/courier-config — never returns secrets, just which
 *  provider is configured (used to show "Configured" in Settings). */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { data } = await supabase
      .from('courier_settings')
      .select('provider, pathao_store_id, pathao_default_city_id, pathao_default_zone_id, pathao_default_area_id')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!data) return NextResponse.json({ configured: false })
    return NextResponse.json({ configured: true, ...data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/courier-config (admin+) — verifies credentials against the
 *  provider before saving, same "verify before save" discipline as the
 *  WhatsApp/AI config routes. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    const provider = body.provider
    if (provider !== 'steadfast' && provider !== 'pathao') {
      return bad('provider must be "steadfast" or "pathao"')
    }

    const row: Record<string, unknown> = { account_id: accountId, provider }

    if (provider === 'steadfast') {
      const apiKey = typeof body.steadfast_api_key === 'string' ? body.steadfast_api_key.trim() : ''
      const secretKey = typeof body.steadfast_secret_key === 'string' ? body.steadfast_secret_key.trim() : ''
      if (!apiKey || !secretKey) return bad('steadfast_api_key and steadfast_secret_key are required')

      const ok = await steadfastVerifyCredentials({ apiKey, secretKey })
      if (!ok) return bad('Steadfast rejected these credentials')

      row.steadfast_api_key = encrypt(apiKey)
      row.steadfast_secret_key = encrypt(secretKey)
    } else {
      const clientId = typeof body.pathao_client_id === 'string' ? body.pathao_client_id.trim() : ''
      const clientSecret = typeof body.pathao_client_secret === 'string' ? body.pathao_client_secret.trim() : ''
      const username = typeof body.pathao_username === 'string' ? body.pathao_username.trim() : ''
      const password = typeof body.pathao_password === 'string' ? body.pathao_password.trim() : ''
      const storeId = typeof body.pathao_store_id === 'string' ? body.pathao_store_id.trim() : ''
      const cityId = typeof body.pathao_default_city_id === 'string' ? body.pathao_default_city_id.trim() : ''
      const zoneId = typeof body.pathao_default_zone_id === 'string' ? body.pathao_default_zone_id.trim() : ''
      const areaId = typeof body.pathao_default_area_id === 'string' ? body.pathao_default_area_id.trim() : ''
      if (!clientId || !clientSecret || !username || !password || !storeId || !cityId || !zoneId || !areaId) {
        return bad('All Pathao fields are required')
      }

      const ok = await pathaoVerifyCredentials({
        clientId,
        clientSecret,
        username,
        password,
        storeId,
        defaultCityId: cityId,
        defaultZoneId: zoneId,
        defaultAreaId: areaId,
      })
      if (!ok) return bad('Pathao rejected these credentials')

      row.pathao_client_id = encrypt(clientId)
      row.pathao_client_secret = encrypt(clientSecret)
      row.pathao_username = encrypt(username)
      row.pathao_password = encrypt(password)
      row.pathao_store_id = storeId
      row.pathao_default_city_id = cityId
      row.pathao_default_zone_id = zoneId
      row.pathao_default_area_id = areaId
    }

    const { error } = await supabase.from('courier_settings').upsert(row, { onConflict: 'account_id' })
    if (error) {
      console.error('[courier-config POST] upsert error:', error)
      return NextResponse.json({ error: 'Failed to save courier settings' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/courier-config (admin+) */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase.from('courier_settings').delete().eq('account_id', accountId)
    if (error) {
      console.error('[courier-config DELETE] delete error:', error)
      return NextResponse.json({ error: 'Failed to remove courier settings' }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
