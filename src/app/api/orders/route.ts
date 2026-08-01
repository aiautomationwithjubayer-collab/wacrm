import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

/** GET /api/orders — list, newest first. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')

    let query = supabase
      .from('orders')
      .select('id, contact_id, product_id, fields, quantity, unit_price, status, delivery_address, phone, courier_status, courier_tracking_code, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(200)

    if (status) query = query.eq('status', status)

    const { data, error } = await query
    if (error) {
      console.error('[orders GET] fetch error:', error)
      return NextResponse.json({ error: 'Failed to load orders' }, { status: 500 })
    }
    return NextResponse.json({ orders: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
