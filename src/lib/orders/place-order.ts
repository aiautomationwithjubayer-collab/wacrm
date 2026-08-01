import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Order placement for the `place_order` AI tool. Mirrors the reference
 * `Order`/`Order.decrement_stock()` design: a duplicate-order guard (same
 * contact, same day, an existing unconfirmed/confirmed order) that the
 * model must relay verbatim rather than silently create a second order,
 * and a stock decrement on confirm.
 *
 * By the time this tool is called the model has already gathered every
 * field in `ai_configs.order_fields` (its own docstring instructs this),
 * so orders created here go straight to `confirmed` — there's no
 * intermediate "awaiting_info" state to manage from the WhatsApp path
 * (that status exists in the schema for a future non-chat order source,
 * e.g. a website checkout button, not built in this pass).
 */

export interface PlaceOrderItem {
  productId?: string
  title: string
  quantity: number
  unitPrice: number
}

export interface PlaceOrderArgs {
  accountId: string
  conversationId: string | null
  contactId: string | null
  /** Free-form fields keyed by `ai_configs.order_fields` (Name/Phone/
   *  Address/Product/Quantity by default). */
  fields: Record<string, unknown>
  /** Present for a multi-product order; absent for the single-product
   *  1-click path (then `productId`/`quantity`/`unitPrice` come from
   *  `fields` directly). */
  items?: PlaceOrderItem[]
  productId?: string | null
  quantity?: number
  unitPrice?: number | null
  /** Set true to bypass the duplicate-order guard — the tool sets this
   *  only after the model has told the customer about the existing order
   *  and they explicitly confirmed they want a new one anyway. */
  confirmedDuplicate?: boolean
}

export type PlaceOrderResult =
  | { kind: 'duplicate'; existingOrderId: string }
  | { kind: 'created'; orderId: string }
  | { kind: 'error'; message: string }

function fieldString(fields: Record<string, unknown>, key: string): string | null {
  const v = fields[key]
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/**
 * Same contact + an order created today that's still `confirmed` (not
 * cancelled) → treat a new placement as a likely duplicate unless the
 * caller already confirmed it isn't.
 */
async function findTodaysDuplicate(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<string | null> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)

  const { data } = await db
    .from('orders')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'confirmed')
    .gte('created_at', startOfDay.toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  return data?.id ?? null
}

export async function placeOrder(
  db: SupabaseClient,
  args: PlaceOrderArgs,
): Promise<PlaceOrderResult> {
  const { accountId, conversationId, contactId, fields, items, confirmedDuplicate } = args

  if (contactId && !confirmedDuplicate) {
    const duplicateId = await findTodaysDuplicate(db, accountId, contactId)
    if (duplicateId) {
      return { kind: 'duplicate', existingOrderId: duplicateId }
    }
  }

  const quantity = args.quantity ?? 1
  const unitPrice = args.unitPrice ?? null
  const deliveryAddress = fieldString(fields, 'Address')
  const phone = fieldString(fields, 'Phone')

  const { data: order, error: orderError } = await db
    .from('orders')
    .insert({
      account_id: accountId,
      conversation_id: conversationId,
      contact_id: contactId,
      product_id: args.productId ?? null,
      fields,
      quantity,
      unit_price: unitPrice,
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
      delivery_address: deliveryAddress,
      phone,
    })
    .select('id')
    .single()

  if (orderError || !order) {
    return { kind: 'error', message: orderError?.message ?? 'Failed to create order' }
  }

  if (items && items.length > 0) {
    const { error: itemsError } = await db.from('order_items').insert(
      items.map((item) => ({
        order_id: order.id,
        product_id: item.productId ?? null,
        title: item.title,
        quantity: item.quantity,
        unit_price: item.unitPrice,
      })),
    )
    if (itemsError) {
      return { kind: 'error', message: `Order created but items failed: ${itemsError.message}` }
    }
    for (const item of items) {
      if (item.productId) await decrementStock(db, item.productId, item.quantity)
    }
  } else if (args.productId) {
    await decrementStock(db, args.productId, quantity)
  }

  return { kind: 'created', orderId: order.id }
}

/**
 * Decrements `products.stock_quantity` for a confirmed order, floored at
 * 0, and flips `in_stock` to false once it hits 0 — mirrors
 * `Order.decrement_stock()`. A NULL `stock_quantity` means stock isn't
 * tracked for this product; nothing to decrement, so this is a no-op.
 */
export async function decrementStock(
  db: SupabaseClient,
  productId: string,
  quantity: number,
): Promise<void> {
  const { data: product } = await db
    .from('products')
    .select('stock_quantity')
    .eq('id', productId)
    .maybeSingle()

  if (!product || product.stock_quantity === null || product.stock_quantity === undefined) return

  const remaining = Math.max(0, product.stock_quantity - quantity)
  await db
    .from('products')
    .update({ stock_quantity: remaining, in_stock: remaining > 0 })
    .eq('id', productId)
}

export async function cancelOrder(
  db: SupabaseClient,
  accountId: string,
  orderId: string,
  reason: string,
): Promise<{ ok: boolean; message: string }> {
  const { data: order } = await db
    .from('orders')
    .select('id, status')
    .eq('account_id', accountId)
    .eq('id', orderId)
    .maybeSingle()

  if (!order) return { ok: false, message: 'Order not found' }
  if (order.status === 'cancelled') return { ok: true, message: 'Order was already cancelled' }

  const { error } = await db
    .from('orders')
    .update({ status: 'cancelled' })
    .eq('id', orderId)

  if (error) return { ok: false, message: error.message }
  // No dedicated cancellation-reason column — the reason stays in the
  // WhatsApp conversation transcript itself (the tool result string the
  // model relays), which is already persisted per-message.
  return { ok: true, message: `Order cancelled. Reason: ${reason}` }
}
