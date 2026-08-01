import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: vi.fn(() =>
    Response.json({ error: 'auth failed' }, { status: 403 }),
  ),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(() => ({ success: true })),
  rateLimitResponse: vi.fn(),
  RATE_LIMITS: { adminAction: {} },
}))

import { POST } from './route'

// Per-test counts returned by the seat-limit check's two `count`
// queries, keyed by table name.
let memberCount = 0
let inviteCount = 0
let insertShouldSucceed = true

function makeSupabase() {
  return {
    from(table: string) {
      return {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          const countQuery = {
            eq: () => countQuery,
            is: () => countQuery,
            gt: () =>
              Promise.resolve({
                count: table === 'account_invitations' ? inviteCount : 0,
                error: null,
              }),
            then: (resolve: (v: unknown) => void) =>
              resolve({
                count: table === 'profiles' ? memberCount : 0,
                error: null,
              }),
          }
          if (opts?.count) return countQuery
          // Post-insert `.select().single()` chain — unused by the
          // limit-reached tests (they never reach the insert).
          return {
            single: () =>
              Promise.resolve(
                insertShouldSucceed
                  ? {
                      data: {
                        id: 'inv-1',
                        role: 'agent',
                        label: null,
                        expires_at: new Date().toISOString(),
                        created_at: new Date().toISOString(),
                      },
                      error: null,
                    }
                  : { data: null, error: { message: 'insert failed' } },
              ),
          }
        },
        insert: () => ({
          select: () => ({
            single: () =>
              Promise.resolve(
                insertShouldSucceed
                  ? {
                      data: {
                        id: 'inv-1',
                        role: 'agent',
                        label: null,
                        expires_at: new Date().toISOString(),
                        created_at: new Date().toISOString(),
                      },
                      error: null,
                    }
                  : { data: null, error: { message: 'insert failed' } },
              ),
          }),
        }),
      }
    },
  }
}

const context = {
  get supabase() {
    return makeSupabase()
  },
  accountId: 'account-1',
  userId: 'user-1',
  role: 'admin',
  account: { id: 'account-1', name: 'Acme' },
}

function request(body: unknown) {
  return new Request('http://localhost/api/account/invitations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  mocks.requireRole.mockReset()
  mocks.requireRole.mockResolvedValue(context)
  memberCount = 1 // just the owner
  inviteCount = 0
  insertShouldSucceed = true
})

describe('POST /api/account/invitations — seat limit', () => {
  it('creates the invite when the account has one seat free (1 member, 0 pending)', async () => {
    const res = await POST(request({ role: 'agent' }))
    expect(res.status).toBe(201)
  })

  it('refuses with 400 once members alone reach the 2-seat cap', async () => {
    memberCount = 2
    const res = await POST(request({ role: 'agent' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/2-member limit/)
  })

  it('refuses with 400 when 1 member + 1 pending invite already fill both seats', async () => {
    memberCount = 1
    inviteCount = 1
    const res = await POST(request({ role: 'agent' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/2-member limit/)
  })
})
