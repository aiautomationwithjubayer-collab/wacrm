import { describe, it, expect, vi, afterEach } from 'vitest'
import { appendInboundImage } from './vision'

describe('appendInboundImage', () => {
  it('appends a new user turn with the image and no caption', () => {
    const result = appendInboundImage(
      [{ role: 'assistant', content: 'How can I help?' }],
      { dataUri: 'data:image/jpeg;base64,AAAA', caption: null },
    )
    expect(result).toHaveLength(2)
    expect(result[1]).toEqual({
      role: 'user',
      content: [{ type: 'image_url', url: 'data:image/jpeg;base64,AAAA' }],
    })
  })

  it('includes the caption as a leading text part when present', () => {
    const result = appendInboundImage([], {
      dataUri: 'data:image/png;base64,BBBB',
      caption: 'is this in stock?',
    })
    expect(result[0].content).toEqual([
      { type: 'text', text: 'is this in stock?' },
      { type: 'image_url', url: 'data:image/png;base64,BBBB' },
    ])
  })

  it('works on an empty conversation (image-only inbound, no history)', () => {
    const result = appendInboundImage([], { dataUri: 'data:image/jpeg;base64,X', caption: null })
    expect(result).toHaveLength(1)
    expect(result[0].role).toBe('user')
  })
})

// fetchLatestInboundImage hits the DB + Meta API directly; covered at
// the auto-reply.ts integration level (mocked) rather than re-mocking
// getMediaUrl/downloadMedia/decrypt here in isolation.
describe('module sanity', () => {
  afterEach(() => vi.restoreAllMocks())
  it('exports the expected functions', async () => {
    const mod = await import('./vision')
    expect(typeof mod.fetchLatestInboundImage).toBe('function')
    expect(typeof mod.appendInboundImage).toBe('function')
  })
})
