import { describe, it, expect, vi } from 'vitest'
import { placeOrder, cancelOrder, decrementStock } from './place-order'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Minimal chainable mock scoped per table, matching the query shapes
 * `place-order.ts` actually issues. Each test configures only the tables
 * it touches; unconfigured tables throw so a missing mock fails loudly
 * instead of silently returning undefined.
 */
function makeDb(overrides: {
  orders?: {
    duplicateId?: string | null
    insertedId?: string
    insertError?: { message: string } | null
    cancelTarget?: { id: string; status: string } | null
  }
  products?: { stockQuantity: number | null }
  itemsInsertError?: { message: string } | null
}): SupabaseClient {
  const inserted: { table: string; row: unknown }[] = []
  const updated: { table: string; id: string; payload: Record<string, unknown> }[] = []

  const db = {
    from(table: string) {
      if (table === 'orders') {
        // Recursive chain: .eq()/.gte()/.order()/.limit() all return the
        // same chainable object, so both findTodaysDuplicate's longer
        // chain and cancelOrder's shorter one terminate correctly at
        // whichever .maybeSingle() they call.
        const selectChain = {
          eq: () => selectChain,
          gte: () => selectChain,
          order: () => selectChain,
          limit: () => selectChain,
          maybeSingle: () =>
            Promise.resolve({
              data:
                overrides.orders?.cancelTarget !== undefined
                  ? overrides.orders.cancelTarget
                  : overrides.orders?.duplicateId
                    ? { id: overrides.orders.duplicateId }
                    : null,
              error: null,
            }),
        }
        return {
          select: (_cols: string) => selectChain,
          insert: (row: unknown) => {
            inserted.push({ table: 'orders', row })
            return {
              select: () => ({
                single: () =>
                  Promise.resolve(
                    overrides.orders?.insertError
                      ? { data: null, error: overrides.orders.insertError }
                      : { data: { id: overrides.orders?.insertedId ?? 'order-1' }, error: null },
                  ),
              }),
            }
          },
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => {
              updated.push({ table: 'orders', id, payload })
              return Promise.resolve({ error: null })
            },
          }),
        }
      }
      if (table === 'order_items') {
        return {
          insert: (rows: unknown[]) => {
            inserted.push({ table: 'order_items', row: rows })
            return Promise.resolve({ error: overrides.itemsInsertError ?? null })
          },
        }
      }
      if (table === 'products') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: { stock_quantity: overrides.products?.stockQuantity ?? null },
                  error: null,
                }),
            }),
          }),
          update: (payload: Record<string, unknown>) => ({
            eq: (_col: string, id: string) => {
              updated.push({ table: 'products', id, payload })
              return Promise.resolve({ error: null })
            },
          }),
        }
      }
      throw new Error(`Unmocked table: ${table}`)
    },
  }

  ;(db as unknown as { __inserted: typeof inserted }).__inserted = inserted
  ;(db as unknown as { __updated: typeof updated }).__updated = updated
  return db as unknown as SupabaseClient
}

describe('placeOrder', () => {
  it('creates a confirmed order when there is no duplicate', async () => {
    const db = makeDb({ orders: { duplicateId: null, insertedId: 'order-42' } })
    const result = await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      fields: { Name: 'Jane', Phone: '017...', Address: 'Dhaka', Product: 'Shirt', Quantity: '1' },
      productId: 'prod-1',
      quantity: 1,
    })
    expect(result).toEqual({ kind: 'created', orderId: 'order-42' })
    const [insertedOrder] = (db as unknown as { __inserted: { table: string; row: Record<string, unknown> }[] }).__inserted
    expect(insertedOrder.row.status).toBe('confirmed')
    expect(insertedOrder.row.delivery_address).toBe('Dhaka')
  })

  it('returns a duplicate result instead of creating a second order', async () => {
    const db = makeDb({ orders: { duplicateId: 'order-existing' } })
    const result = await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      fields: {},
    })
    expect(result).toEqual({ kind: 'duplicate', existingOrderId: 'order-existing' })
  })

  it('bypasses the duplicate check when confirmedDuplicate is set', async () => {
    const db = makeDb({ orders: { duplicateId: 'order-existing', insertedId: 'order-new' } })
    const result = await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      fields: {},
      confirmedDuplicate: true,
    })
    expect(result).toEqual({ kind: 'created', orderId: 'order-new' })
  })

  it('surfaces an insert error as an error result', async () => {
    const db = makeDb({ orders: { insertError: { message: 'db exploded' } } })
    const result = await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: null,
      contactId: null,
      fields: {},
    })
    expect(result).toEqual({ kind: 'error', message: 'db exploded' })
  })

  it('decrements product stock on a single-product order', async () => {
    const db = makeDb({
      orders: { insertedId: 'order-1' },
      products: { stockQuantity: 5 },
    })
    await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: null,
      contactId: null,
      fields: {},
      productId: 'prod-1',
      quantity: 2,
    })
    const updates = (db as unknown as { __updated: { table: string; id: string; payload: Record<string, unknown> }[] }).__updated
    const productUpdate = updates.find((u) => u.table === 'products')
    expect(productUpdate).toEqual({
      table: 'products',
      id: 'prod-1',
      payload: { stock_quantity: 3, in_stock: true },
    })
  })

  it('creates order_items for a multi-product order', async () => {
    const db = makeDb({ orders: { insertedId: 'order-1' }, products: { stockQuantity: null } })
    await placeOrder(db, {
      accountId: 'acc-1',
      conversationId: null,
      contactId: null,
      fields: {},
      items: [
        { productId: 'p1', title: 'Shirt', quantity: 1, unitPrice: 500 },
        { title: 'Custom item', quantity: 2, unitPrice: 100 },
      ],
    })
    const itemsInsert = (db as unknown as { __inserted: { table: string; row: Record<string, unknown> }[] }).__inserted.find(
      (i) => i.table === 'order_items',
    )
    expect(itemsInsert?.row).toHaveLength(2)
  })
})

describe('decrementStock', () => {
  it('is a no-op when stock is not tracked (null)', async () => {
    const db = makeDb({ products: { stockQuantity: null } })
    await decrementStock(db, 'prod-1', 3)
    const updates = (db as unknown as { __updated: unknown[] }).__updated
    expect(updates).toHaveLength(0)
  })

  it('floors at 0 and flips in_stock false', async () => {
    const db = makeDb({ products: { stockQuantity: 1 } })
    await decrementStock(db, 'prod-1', 5)
    const updates = (db as unknown as { __updated: { payload: Record<string, unknown> }[] }).__updated
    expect(updates[0].payload).toEqual({ stock_quantity: 0, in_stock: false })
  })
})

describe('cancelOrder', () => {
  it('returns not-found when the order does not belong to the account', async () => {
    const db = makeDb({ orders: { cancelTarget: null } })
    const result = await cancelOrder(db, 'acc-1', 'order-1', 'customer changed mind')
    expect(result).toEqual({ ok: false, message: 'Order not found' })
  })

  it('is idempotent on an already-cancelled order', async () => {
    const db = makeDb({ orders: { cancelTarget: { id: 'order-1', status: 'cancelled' } } })
    const result = await cancelOrder(db, 'acc-1', 'order-1', 'reason')
    expect(result).toEqual({ ok: true, message: 'Order was already cancelled' })
  })

  it('cancels a confirmed order and includes the reason in the message', async () => {
    const db = makeDb({ orders: { cancelTarget: { id: 'order-1', status: 'confirmed' } } })
    const result = await cancelOrder(db, 'acc-1', 'order-1', 'customer changed mind')
    expect(result.ok).toBe(true)
    expect(result.message).toContain('customer changed mind')
  })
})
