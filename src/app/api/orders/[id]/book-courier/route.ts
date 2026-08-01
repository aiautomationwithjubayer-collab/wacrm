import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { steadfastCreateOrder } from '@/lib/courier/steadfast'
import { pathaoCreateOrder } from '@/lib/courier/pathao'
import { CourierError } from '@/lib/courier/types'

/**
 * POST /api/orders/[id]/book-courier (admin+)
 *
 * Manual "Book Courier" button — calls the same adapters the
 * `check_delivery_status`/place-order path would use, so a human can
 * book a shipment the AI didn't (or retry one that failed).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')

    const { data: order } = await supabase
      .from('orders')
      .select('id, delivery_address, phone, unit_price, quantity, courier_consignment_id, fields')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    if (order.courier_consignment_id) {
      return NextResponse.json({ error: 'Order is already booked with a courier' }, { status: 400 })
    }
    if (!order.delivery_address || !order.phone) {
      return NextResponse.json({ error: 'Order is missing a delivery address or phone number' }, { status: 400 })
    }

    const { data: courierSettings } = await supabase
      .from('courier_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!courierSettings) {
      return NextResponse.json({ error: 'No courier account configured. Add one in Settings.' }, { status: 400 })
    }

    const codAmount = (order.unit_price ?? 0) * (order.quantity ?? 1)
    const fieldsName = order.fields && typeof order.fields === 'object' ? (order.fields as Record<string, unknown>).Name : undefined
    const bookingArgs = {
      invoice: order.id,
      recipientName: typeof fieldsName === 'string' && fieldsName.trim() ? fieldsName.trim() : 'Customer',
      recipientPhone: order.phone,
      recipientAddress: order.delivery_address,
      codAmount,
    }

    let booking
    try {
      booking =
        courierSettings.provider === 'steadfast'
          ? await steadfastCreateOrder(
              {
                apiKey: decrypt(courierSettings.steadfast_api_key),
                secretKey: decrypt(courierSettings.steadfast_secret_key),
              },
              bookingArgs,
            )
          : await pathaoCreateOrder(
              {
                clientId: decrypt(courierSettings.pathao_client_id),
                clientSecret: decrypt(courierSettings.pathao_client_secret),
                username: decrypt(courierSettings.pathao_username),
                password: decrypt(courierSettings.pathao_password),
                storeId: courierSettings.pathao_store_id,
                defaultCityId: courierSettings.pathao_default_city_id,
                defaultZoneId: courierSettings.pathao_default_zone_id,
                defaultAreaId: courierSettings.pathao_default_area_id,
              },
              bookingArgs,
            )
    } catch (err) {
      const message = err instanceof CourierError || err instanceof Error ? err.message : 'Unknown courier error'
      return NextResponse.json({ error: message }, { status: 502 })
    }

    await supabase
      .from('orders')
      .update({
        courier_consignment_id: booking.consignmentId,
        courier_tracking_code: booking.trackingCode,
        courier_status: booking.status,
      })
      .eq('id', id)

    return NextResponse.json({ success: true, booking })
  } catch (err) {
    return toErrorResponse(err)
  }
}
