import { afterEach, describe, expect, it, vi } from 'vitest'
import { steadfastCreateOrder, steadfastGetStatus, steadfastVerifyCredentials } from './steadfast'
import { CourierError } from './types'

const CREDS = { apiKey: 'test-key', secretKey: 'test-secret' } as const

function jsonFetch(status: number, body: unknown) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('steadfastCreateOrder', () => {
  it('POSTs to create_order with Api-Key/Secret-Key headers and returns normalized result', async () => {
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}
    let capturedBody: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedHeaders = init?.headers as Record<string, string>
        capturedBody = JSON.parse(init?.body as string)
        return {
          ok: true,
          json: async () => ({
            consignment: { consignment_id: 12345, tracking_code: 'TRK123', status: 'in_review' },
          }),
        } as Response
      }),
    )

    const result = await steadfastCreateOrder(CREDS, {
      invoice: 'INV-1',
      recipientName: 'Jane',
      recipientPhone: '01700000000',
      recipientAddress: 'Dhaka',
      codAmount: 500,
    })

    expect(capturedUrl).toBe('https://portal.packzy.com/api/v1/create_order')
    expect(capturedHeaders['Api-Key']).toBe('test-key')
    expect(capturedHeaders['Secret-Key']).toBe('test-secret')
    expect(capturedBody.recipient_name).toBe('Jane')
    expect(result).toEqual({ consignmentId: '12345', trackingCode: 'TRK123', status: 'in_review' })
  })

  it('throws CourierError with the server message on failure', async () => {
    vi.stubGlobal('fetch', jsonFetch(422, { message: 'Invalid phone number' }))
    await expect(
      steadfastCreateOrder(CREDS, {
        invoice: 'INV-1',
        recipientName: 'Jane',
        recipientPhone: 'bad',
        recipientAddress: 'Dhaka',
        codAmount: 500,
      }),
    ).rejects.toThrow(/Invalid phone number/)
  })
})

describe('steadfastGetStatus', () => {
  it('checks by consignment id when provided', async () => {
    let capturedUrl = ''
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        capturedUrl = url
        return { ok: true, json: async () => ({ delivery_status: 'delivered' }) } as Response
      }),
    )
    await expect(steadfastGetStatus(CREDS, { consignmentId: '99' })).resolves.toBe('delivered')
    expect(capturedUrl).toBe('https://portal.packzy.com/api/v1/status_by_cid/99')
  })

  it('throws when no identifier is given', async () => {
    await expect(steadfastGetStatus(CREDS, {})).rejects.toThrow(CourierError)
  })
})

describe('steadfastVerifyCredentials', () => {
  it('returns false on 401/403', async () => {
    vi.stubGlobal('fetch', jsonFetch(401, {}))
    await expect(steadfastVerifyCredentials(CREDS)).resolves.toBe(false)
  })

  it('returns true on any other response', async () => {
    vi.stubGlobal('fetch', jsonFetch(404, {}))
    await expect(steadfastVerifyCredentials(CREDS)).resolves.toBe(true)
  })
})
