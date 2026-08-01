import { afterEach, describe, expect, it, vi } from 'vitest'
import { pathaoCreateOrder, pathaoGetStatus, pathaoVerifyCredentials } from './pathao'
import { CourierError } from './types'

const CREDS = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
  username: 'user@example.com',
  password: 'pw',
  storeId: 'store-1',
  defaultCityId: 'city-1',
  defaultZoneId: 'zone-1',
  defaultAreaId: 'area-1',
} as const

function mockFetchSequence(...responses: { ok: boolean; status?: number; json: unknown }[]) {
  let call = 0
  return vi.fn(async () => {
    const r = responses[Math.min(call, responses.length - 1)]
    call++
    return { ok: r.ok, status: r.status ?? (r.ok ? 200 : 400), json: async () => r.json } as Response
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pathaoCreateOrder', () => {
  it('fetches a fresh token then POSTs the order with resolved city/zone/area ids', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init })
        if (url.endsWith('/issue-token')) {
          return { ok: true, json: async () => ({ access_token: 'tok-abc' }) } as Response
        }
        return {
          ok: true,
          json: async () => ({
            data: { consignment_id: 'C1', tracking_code: 'TRK1', order_status: 'pending' },
          }),
        } as Response
      }),
    )

    const result = await pathaoCreateOrder(CREDS, {
      invoice: 'INV-1',
      recipientName: 'Jane',
      recipientPhone: '01700000000',
      recipientAddress: 'Dhaka',
      codAmount: 500,
    })

    expect(calls[0].url).toBe('https://api-hermes.pathao.com/aladdin/api/v1/issue-token')
    expect(calls[1].url).toBe('https://api-hermes.pathao.com/aladdin/api/v1/orders')
    const orderBody = JSON.parse(calls[1].init?.body as string)
    expect(orderBody.recipient_city).toBe('city-1')
    expect(orderBody.recipient_zone).toBe('zone-1')
    expect(orderBody.recipient_area).toBe('area-1')
    expect((calls[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-abc')
    expect(result).toEqual({ consignmentId: 'C1', trackingCode: 'TRK1', status: 'pending' })
  })

  it('throws CourierError when the token grant fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchSequence({ ok: false, status: 401, json: { message: 'invalid client' } }),
    )
    await expect(
      pathaoCreateOrder(CREDS, {
        invoice: 'INV-1',
        recipientName: 'Jane',
        recipientPhone: '01700000000',
        recipientAddress: 'Dhaka',
        codAmount: 500,
      }),
    ).rejects.toThrow(/invalid client/)
  })
})

describe('pathaoGetStatus', () => {
  it('re-fetches a token then GETs order info', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchSequence(
        { ok: true, json: { access_token: 'tok-xyz' } },
        { ok: true, json: { data: { order_status: 'delivered' } } },
      ),
    )
    await expect(pathaoGetStatus(CREDS, 'C1')).resolves.toBe('delivered')
  })
})

describe('pathaoVerifyCredentials', () => {
  it('returns true when the token grant succeeds', async () => {
    vi.stubGlobal('fetch', mockFetchSequence({ ok: true, json: { access_token: 'tok' } }))
    await expect(pathaoVerifyCredentials(CREDS)).resolves.toBe(true)
  })

  it('returns false when the token grant fails, without throwing', async () => {
    vi.stubGlobal('fetch', mockFetchSequence({ ok: false, status: 401, json: {} }))
    await expect(pathaoVerifyCredentials(CREDS)).resolves.toBe(false)
  })
})

describe('CourierError sanity', () => {
  it('is a real Error subclass', () => {
    expect(new CourierError('x')).toBeInstanceOf(Error)
  })
})
