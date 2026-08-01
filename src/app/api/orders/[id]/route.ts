import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

const VALID_STATUSES = ['awaiting_info', 'confirmed', 'cancelled']

/** GET /api/orders/[id] */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('agent')
    const { data, error } = await supabase
      .from('orders')
      .select('*, order_items(*)')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (error) {
      console.error('[orders/[id] GET] fetch error:', error)
      return NextResponse.json({ error: 'Failed to load order' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    return NextResponse.json({ order: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH /api/orders/[id] (admin+) — manual status change. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const patch: Record<string, unknown> = {}
    if (typeof body.status === 'string') {
      if (!VALID_STATUSES.includes(body.status)) {
        return NextResponse.json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` }, { status: 400 })
      }
      patch.status = body.status
      if (body.status === 'confirmed') patch.confirmed_at = new Date().toISOString()
    }
    if (typeof body.delivery_address === 'string') patch.delivery_address = body.delivery_address
    if (typeof body.phone === 'string') patch.phone = body.phone

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const { error } = await supabase.from('orders').update(patch).eq('account_id', accountId).eq('id', id)
    if (error) {
      console.error('[orders/[id] PATCH] update error:', error)
      return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
