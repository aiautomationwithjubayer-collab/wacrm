import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createEvolutionProvider,
  createInstance,
  fetchQrCode,
  getConnectionState,
  setWebhook,
} from './evolution-adapter'
import { UnsupportedOperationError } from './provider'

const CREDS = {
  baseUrl: 'http://localhost:8080',
  apiKey: 'test-api-key',
  instanceName: 'test-instance',
} as const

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

describe('createInstance', () => {
  it('POSTs instance/create with the instance name (no webhook bundled)', async () => {
    let capturedUrl = ''
    let capturedBody: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedBody = JSON.parse(init?.body as string)
        return { ok: true, json: async () => ({}) } as Response
      }),
    )

    await createInstance(CREDS)

    expect(capturedUrl).toBe('http://localhost:8080/instance/create')
    expect(capturedBody.instanceName).toBe('test-instance')
    expect(capturedBody.webhook).toBeUndefined()
  })

  it('throws with the server-provided message on failure', async () => {
    vi.stubGlobal('fetch', jsonFetch(500, { message: 'instance already exists' }))
    await expect(createInstance(CREDS)).rejects.toThrow(/instance already exists/)
  })
})

describe('setWebhook', () => {
  it('POSTs webhook/set/{instance} with the webhook url and events', async () => {
    let capturedUrl = ''
    let capturedBody: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedBody = JSON.parse(init?.body as string)
        return { ok: true, json: async () => ({}) } as Response
      }),
    )

    await setWebhook(CREDS, 'https://crm.example.com/api/whatsapp/webhook/evolution/secret123')

    expect(capturedUrl).toBe('http://localhost:8080/webhook/set/test-instance')
    expect(capturedBody.webhook).toEqual({
      enabled: true,
      url: 'https://crm.example.com/api/whatsapp/webhook/evolution/secret123',
      events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
      byEvents: false,
      base64: false,
    })
  })

  it('throws with the server-provided message on failure', async () => {
    vi.stubGlobal('fetch', jsonFetch(500, { message: 'instance not found' }))
    await expect(setWebhook(CREDS, 'https://x/webhook')).rejects.toThrow(/instance not found/)
  })
})

describe('getConnectionState', () => {
  it('returns the reported state', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, { instance: { state: 'open' } }))
    await expect(getConnectionState(CREDS)).resolves.toBe('open')
  })

  it('defaults to close when state is missing', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, {}))
    await expect(getConnectionState(CREDS)).resolves.toBe('close')
  })
})

describe('fetchQrCode', () => {
  it('returns the QR payload with an expiry when present', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, { base64: 'data:image/png;base64,AAAA' }))
    const result = await fetchQrCode(CREDS)
    expect(result?.qr).toBe('data:image/png;base64,AAAA')
    expect(result?.expiresAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('returns null when the instance is already connected (no QR)', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, {}))
    await expect(fetchQrCode(CREDS)).resolves.toBeNull()
  })
})

describe('createEvolutionProvider — sendText', () => {
  it('POSTs to message/sendText and returns the provider message id', async () => {
    let capturedUrl = ''
    let capturedBody: Record<string, unknown> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url
        capturedBody = JSON.parse(init?.body as string)
        return { ok: true, json: async () => ({ key: { id: 'EVO123' } }) } as Response
      }),
    )

    const provider = createEvolutionProvider(CREDS)
    const result = await provider.sendText({ to: '+15550001111', text: 'hi' })

    expect(capturedUrl).toBe('http://localhost:8080/message/sendText/test-instance')
    expect(capturedBody).toEqual({ number: '+15550001111', text: 'hi' })
    expect(result).toEqual({ providerMessageId: 'EVO123' })
  })

  it('throws when the response has no message id', async () => {
    vi.stubGlobal('fetch', jsonFetch(200, {}))
    const provider = createEvolutionProvider(CREDS)
    await expect(provider.sendText({ to: '+1', text: 'hi' })).rejects.toThrow(/no message id/)
  })
})

describe('createEvolutionProvider — sendMedia (v1 stub)', () => {
  it('throws UnsupportedOperationError without touching the network', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('sendMedia must not call fetch in v1')
      }),
    )
    const provider = createEvolutionProvider(CREDS)
    await expect(
      provider.sendMedia({ to: '+1', mediaKind: 'image', mediaUrl: 'https://x/img.png' }),
    ).rejects.toThrow(UnsupportedOperationError)
  })
})
