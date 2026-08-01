import { afterEach, describe, expect, it, vi } from 'vitest'
import { WASENDER_DEFAULT_BASE_URL, createWasenderProvider, getStatus } from './wasender-adapter'
import { UnsupportedOperationError } from './provider'

const CREDS = { apiKey: 'test-token' } as const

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

describe('getStatus', () => {
  it('GETs /status with the bearer token and returns the reported status', async () => {
    let capturedUrl = ''
    let capturedHeaders: Record<string, string> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedHeaders = init?.headers as Record<string, string>
        return { ok: true, json: async () => ({ status: 'connected' }) } as Response
      }),
    )
    await expect(getStatus(CREDS)).resolves.toBe('connected')
    expect(capturedUrl).toBe(`${WASENDER_DEFAULT_BASE_URL}/status`)
    expect(capturedHeaders.Authorization).toBe('Bearer test-token')
  })

  it('defaults to disconnected when status is missing', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, {}))
    await expect(getStatus(CREDS)).resolves.toBe('disconnected')
  })

  it('throws with the server-provided message on failure', async () => {
    vi.stubGlobal('fetch', jsonFetch(401, { message: 'invalid token' }))
    await expect(getStatus(CREDS)).rejects.toThrow(/invalid token/)
  })

  it('honors a custom baseUrl override', async () => {
    let capturedUrl = ''
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        capturedUrl = url
        return { ok: true, json: async () => ({ status: 'connected' }) } as Response
      }),
    )
    await getStatus({ apiKey: 'x', baseUrl: 'https://self-hosted.example.com/api' })
    expect(capturedUrl).toBe('https://self-hosted.example.com/api/status')
  })
})

describe('createWasenderProvider — sendText', () => {
  it('POSTs to send-message and returns the provider message id', async () => {
    let capturedUrl = ''
    let capturedBody: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedBody = JSON.parse(init?.body as string)
        return {
          ok: true,
          json: async () => ({ success: true, data: { msgId: 100000, jid: '+1', status: 'in_progress' } }),
        } as Response
      }),
    )

    const provider = createWasenderProvider(CREDS)
    const result = await provider.sendText({ to: '+15550001111', text: 'hi' })

    expect(capturedUrl).toBe(`${WASENDER_DEFAULT_BASE_URL}/send-message`)
    expect(capturedBody).toEqual({ to: '+15550001111', text: 'hi' })
    expect(result).toEqual({ providerMessageId: '100000' })
  })

  it('throws when the response has no msgId', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, { success: true, data: {} }))
    const provider = createWasenderProvider(CREDS)
    await expect(provider.sendText({ to: '+1', text: 'hi' })).rejects.toThrow(/no message id/)
  })
})

describe('createWasenderProvider — sendMedia (v1 stub)', () => {
  it('throws UnsupportedOperationError without touching the network', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('sendMedia must not call fetch in v1')
      }),
    )
    const provider = createWasenderProvider(CREDS)
    await expect(
      provider.sendMedia({ to: '+1', mediaKind: 'image', mediaUrl: 'https://x/img.png' }),
    ).rejects.toThrow(UnsupportedOperationError)
  })
})
