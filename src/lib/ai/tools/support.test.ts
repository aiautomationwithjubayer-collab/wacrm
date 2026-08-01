import { describe, it, expect } from 'vitest'
import { flagPaymentMentionTool, logComplaintTool, escalateToHumanTool } from './support'
import type { ToolContext } from './types'

function makeCtx(overrides: { insertResult?: { data: unknown; error: unknown } } = {}): ToolContext {
  const inserts: { table: string; row: unknown }[] = []
  const db = {
    from(table: string) {
      return {
        insert: (row: unknown) => {
          inserts.push({ table, row })
          return {
            select: () => ({
              single: () =>
                Promise.resolve(overrides.insertResult ?? { data: { id: 'log-1' }, error: null }),
            }),
            // payment_verification_logs has no .select() chain — insert resolves directly
            then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
          }
        },
      }
    },
  }
  ;(db as unknown as { __inserts: typeof inserts }).__inserts = inserts
  return {
    db: db as never,
    accountId: 'acc-1',
    conversationId: 'conv-1',
    contactId: 'contact-1',
    configOwnerUserId: 'user-1',
    embeddingsApiKey: null,
  }
}

describe('flagPaymentMentionTool', () => {
  it('logs the mention and never confirms the order itself', async () => {
    const ctx = makeCtx()
    const result = await flagPaymentMentionTool.execute(
      { amount_type: 'advance', note: 'says paid 500 taka' },
      ctx,
    )
    expect(result).not.toMatch(/confirmed/i)
    const insert = (ctx.db as unknown as { __inserts: { table: string; row: Record<string, unknown> }[] }).__inserts[0]
    expect(insert.table).toBe('payment_verification_logs')
    expect(insert.row.amount_type).toBe('advance')
  })

  it('rejects an invalid amount_type before touching the db', async () => {
    const ctx = makeCtx()
    await expect(flagPaymentMentionTool.execute({ amount_type: 'lots' }, ctx)).rejects.toThrow(
      /amount_type must be one of/,
    )
  })
})

describe('logComplaintTool', () => {
  it('inserts a complaint_logs row and returns a reference in the reply', async () => {
    const ctx = makeCtx({ insertResult: { data: { id: 'complaint-99' }, error: null } })
    const result = await logComplaintTool.execute(
      { complaint_type: 'damaged_product', description: 'box was crushed' },
      ctx,
    )
    expect(result).toContain('complaint-99')
    const insert = (ctx.db as unknown as { __inserts: { table: string; row: Record<string, unknown> }[] }).__inserts[0]
    expect(insert.table).toBe('complaint_logs')
    expect(insert.row.complaint_type).toBe('damaged_product')
  })

  it('rejects an unknown complaint_type', async () => {
    const ctx = makeCtx()
    await expect(
      logComplaintTool.execute({ complaint_type: 'not_a_real_type', description: 'x' }, ctx),
    ).rejects.toThrow(/complaint_type must be one of/)
  })
})

describe('escalateToHumanTool', () => {
  it('returns a HANDOFF_REQUESTED sentinel carrying the reason', async () => {
    const ctx = makeCtx()
    const result = await escalateToHumanTool.execute({ reason: 'customer is angry' }, ctx)
    expect(result).toBe('HANDOFF_REQUESTED: customer is angry')
  })

  it('requires a reason', async () => {
    const ctx = makeCtx()
    await expect(escalateToHumanTool.execute({}, ctx)).rejects.toThrow(/reason/)
  })
})
