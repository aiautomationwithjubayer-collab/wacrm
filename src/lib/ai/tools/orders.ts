import { decrypt } from '@/lib/whatsapp/encryption'
import { placeOrder, cancelOrder, type PlaceOrderItem } from '@/lib/orders/place-order'
import { steadfastGetStatus } from '@/lib/courier/steadfast'
import { pathaoGetStatus } from '@/lib/courier/pathao'
import { asRecord, optionalString, requireString, type Tool, type ToolContext } from './types'

export const placeOrderTool: Tool = {
  definition: {
    name: 'place_order',
    description:
      'Place an order once you have collected every required field from the customer (see the ' +
      'order_fields configured for this business in your instructions). `fields` must be a JSON object ' +
      'using exactly those keys. For a single product, also pass product_id/quantity/unit_price; for ' +
      'multiple products, pass `items` instead — a list of {product_id, title, quantity, unit_price}. ' +
      'If this returns a duplicate-order notice, tell the customer and only call again with ' +
      'confirmed_duplicate=true if they explicitly say they want a separate new order.',
    parameters: {
      type: 'object',
      properties: {
        fields: { type: 'object', description: 'Order form fields, keyed exactly as configured.' },
        product_id: { type: 'string' },
        quantity: { type: 'number' },
        unit_price: { type: 'number' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              product_id: { type: 'string' },
              title: { type: 'string' },
              quantity: { type: 'number' },
              unit_price: { type: 'number' },
            },
            required: ['title', 'quantity', 'unit_price'],
          },
        },
        confirmed_duplicate: { type: 'boolean' },
      },
      required: ['fields'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const fields = rec.fields && typeof rec.fields === 'object' ? (rec.fields as Record<string, unknown>) : {}
    const items = Array.isArray(rec.items)
      ? (rec.items as Record<string, unknown>[]).map(
          (i): PlaceOrderItem => ({
            productId: optionalString(i, 'product_id'),
            title: requireString(i, 'title'),
            quantity: typeof i.quantity === 'number' ? i.quantity : 1,
            unitPrice: typeof i.unit_price === 'number' ? i.unit_price : 0,
          }),
        )
      : undefined

    const result = await placeOrder(ctx.db, {
      accountId: ctx.accountId,
      conversationId: ctx.conversationId,
      contactId: ctx.contactId,
      fields,
      items,
      productId: optionalString(rec, 'product_id') ?? null,
      quantity: typeof rec.quantity === 'number' ? rec.quantity : undefined,
      unitPrice: typeof rec.unit_price === 'number' ? rec.unit_price : undefined,
      confirmedDuplicate: rec.confirmed_duplicate === true,
    })

    if (result.kind === 'duplicate') {
      return `SAME_DAY_DUPLICATE: The customer already has an order placed today (order ${result.existingOrderId}). Tell them this and ask if they meant to place a separate new order — only call place_order again with confirmed_duplicate=true if they say yes.`
    }
    if (result.kind === 'error') {
      return `ORDER_FAILED: ${result.message}`
    }
    return `Order placed successfully. Order id: ${result.orderId}.`
  },
}

export const cancelOrderTool: Tool = {
  definition: {
    name: 'cancel_order',
    description: 'Cancel an existing order by id, with a reason.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['order_id', 'reason'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const orderId = requireString(rec, 'order_id')
    const reason = requireString(rec, 'reason')
    const result = await cancelOrder(ctx.db, ctx.accountId, orderId, reason)
    return result.message
  },
}

export const checkDeliveryStatusTool: Tool = {
  definition: {
    name: 'check_delivery_status',
    description:
      'Look up the courier delivery status for an order. If order_id is omitted, checks the ' +
      "customer's most recent order.",
    parameters: {
      type: 'object',
      properties: { order_id: { type: 'string' } },
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const explicitOrderId = optionalString(rec, 'order_id')

    const orderQuery = ctx.db
      .from('orders')
      .select('id, courier_consignment_id, courier_status')
      .eq('account_id', ctx.accountId)

    const { data: order } = explicitOrderId
      ? await orderQuery.eq('id', explicitOrderId).maybeSingle()
      : await orderQuery
          .eq('contact_id', ctx.contactId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

    if (!order) return 'No matching order found.'
    if (!order.courier_consignment_id) {
      return `Order ${order.id} has not been booked with a courier yet.`
    }

    const { data: courierSettings } = await ctx.db
      .from('courier_settings')
      .select('*')
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (!courierSettings) {
      return `Order ${order.id}'s last known status: ${order.courier_status ?? 'unknown'} (no courier account configured to refresh it live).`
    }

    try {
      const status =
        courierSettings.provider === 'steadfast'
          ? await steadfastGetStatus(
              {
                apiKey: decrypt(courierSettings.steadfast_api_key),
                secretKey: decrypt(courierSettings.steadfast_secret_key),
              },
              { consignmentId: order.courier_consignment_id },
            )
          : await pathaoGetStatus(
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
              order.courier_consignment_id,
            )

      await ctx.db.from('orders').update({ courier_status: status }).eq('id', order.id)
      return `Order ${order.id} delivery status: ${status}.`
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown courier error'
      return `Could not refresh live status (${message}). Last known status: ${order.courier_status ?? 'unknown'}.`
    }
  },
}
