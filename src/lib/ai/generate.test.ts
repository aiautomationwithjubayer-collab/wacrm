import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateReply, parseGeneration } from './generate'
import { AiError, type AiConfig } from './types'

function config(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    sendProductCardEnabled: false,
    sendCollectionEnabled: false,
    imageProductMatchEnabled: false,
    placeOrderEnabled: false,
    complaintHandlingEnabled: false,
    deliveryStatusLookupEnabled: false,
    orderFields: [],
    ...overrides,
  }
}

function okResponse(json: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => json,
  } as unknown as Response
}

function errResponse(status: number, json: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => json,
  } as unknown as Response
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => vi.unstubAllGlobals())

describe('parseGeneration', () => {
  it('returns text with no handoff', () => {
    expect(parseGeneration('Hello there')).toEqual({
      text: 'Hello there',
      handoff: false,
      usage: null,
    })
  })

  it('detects + strips the handoff sentinel', () => {
    expect(parseGeneration('[[HANDOFF]]')).toEqual({
      text: '',
      handoff: true,
      usage: null,
    })
    expect(parseGeneration('Let me get a human [[HANDOFF]]')).toEqual({
      text: 'Let me get a human',
      handoff: true,
      usage: null,
    })
  })

  it('passes usage straight through', () => {
    const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
    expect(parseGeneration('Hi', usage)).toEqual({
      text: 'Hi',
      handoff: false,
      usage,
    })
  })
})

describe('generateReply — OpenAI', () => {
  it('calls the chat completions endpoint and returns the reply', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Sure — happy to help!' } }],
        usage: { prompt_tokens: 42, completion_tokens: 8, total_tokens: 50 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res).toEqual({
      text: 'Sure — happy to help!',
      handoff: false,
      usage: { promptTokens: 42, completionTokens: 8, totalTokens: 50 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.openai.com')
    expect(opts.headers.Authorization).toBe('Bearer sk-test')
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        errResponse(401, { error: { message: 'Incorrect API key' } }),
      ),
    )

    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'invalid_key', status: 401 })
  })

  it('throws on an empty completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okResponse({ choices: [{ message: { content: '' } }] })),
    )
    await expect(
      generateReply({
        config: config(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toBeInstanceOf(AiError)
  })
})

describe('generateReply — OpenRouter (OpenAI-compatible registry dispatch)', () => {
  it('routes to the OpenRouter base URL, not OpenAI', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [{ message: { content: 'Hi from OpenRouter' } }],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openrouter', apiKey: 'sk-or-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res.text).toBe('Hi from OpenRouter')
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('openrouter.ai')
    expect(url).not.toContain('api.openai.com')
    expect(opts.headers.Authorization).toBe('Bearer sk-or-x')
  })

  it('rejects an unregistered provider value', async () => {
    await expect(
      generateReply({
        config: config({ provider: 'not-a-real-provider' as never }),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    ).rejects.toMatchObject({ code: 'unsupported_provider' })
  })
})

describe('generateReply — Anthropic', () => {
  it('calls the messages endpoint with the version header and parses text blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: 'text', text: 'Hi there!' }],
        usage: { input_tokens: 30, output_tokens: 6 },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hello' }],
    })

    // Anthropic reports input/output only — total is summed by normalizeUsage.
    expect(res).toEqual({
      text: 'Hi there!',
      handoff: false,
      usage: { promptTokens: 30, completionTokens: 6, totalTokens: 36 },
    })
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.anthropic.com')
    expect(opts.headers['x-api-key']).toBe('sk-ant-x')
    expect(opts.headers['anthropic-version']).toBeTruthy()
  })

  it('detects handoff in the model output', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        okResponse({ content: [{ type: 'text', text: '[[HANDOFF]]' }] }),
      ),
    )
    const res = await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'I want to speak to a person' }],
    })
    expect(res.handoff).toBe(true)
    expect(res.text).toBe('')
  })

  it('drops a leading assistant turn so the payload starts on the customer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(okResponse({ content: [{ type: 'text', text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'assistant', content: 'Welcome!' },
        { role: 'user', content: 'Hi' },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.messages[0].role).toBe('user')
    expect(body.messages).toHaveLength(1)
  })
})

describe('generateReply — vision content parts', () => {
  it('OpenAI: sends image_url content as-is (data URI or http URL both pass through)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: 'I see a red shirt.' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'is this in stock?' },
            { type: 'image_url', url: 'data:image/jpeg;base64,AAAA' },
          ],
        },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    const userMsg = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(userMsg.content).toEqual([
      { type: 'text', text: 'is this in stock?' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
    ])
  })

  it('Anthropic: a data: URI becomes a base64 source block, not a url block', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ content: [{ type: 'text', text: 'I see a red shirt.' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: [{ type: 'image_url', url: 'data:image/png;base64,BBBB' }] },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    const userMsg = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(userMsg.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } },
    ])
  })

  it('Anthropic: a real http(s) URL stays a url source block', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ content: [{ type: 'text', text: 'ok' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: [{ type: 'image_url', url: 'https://example.com/photo.jpg' }] },
      ],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    const userMsg = body.messages.find((m: { role: string }) => m.role === 'user')
    expect(userMsg.content).toEqual([
      { type: 'image', source: { type: 'url', url: 'https://example.com/photo.jpg' } },
    ])
  })
})

describe('generateReply — tool calling', () => {
  const toolDef = {
    name: 'get_datetime',
    description: 'Returns the current date and time.',
    parameters: { type: 'object', properties: {} },
  }

  it('OpenAI: sends the tools array and parses tool_calls off the response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: 'call_1', function: { name: 'get_datetime', arguments: '{}' } },
              ],
            },
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'What time is it?' }],
      tools: [toolDef],
    })

    expect(res.toolCalls).toEqual([{ id: 'call_1', name: 'get_datetime', arguments: {} }])
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.tools).toEqual([
      { type: 'function', function: { name: toolDef.name, description: toolDef.description, parameters: toolDef.parameters } },
    ])
  })

  it('OpenAI: a subsequent tool-result turn round-trips into the wire messages', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: 'It is 3pm.' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'What time is it?' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call_1', name: 'get_datetime', arguments: {} }],
        },
        { role: 'tool', toolCallId: 'call_1', content: '2026-08-01T15:00:00Z' },
      ],
      tools: [toolDef],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    const toolMsg = body.messages.find((m: { role: string }) => m.role === 'tool')
    expect(toolMsg).toEqual({ role: 'tool', tool_call_id: 'call_1', content: '2026-08-01T15:00:00Z' })
    const assistantToolMsg = body.messages.find(
      (m: { tool_calls?: unknown[] }) => Array.isArray(m.tool_calls),
    )
    expect(assistantToolMsg.tool_calls[0].function.name).toBe('get_datetime')
  })

  it('Anthropic: sends the tools array and parses tool_use blocks off the response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        content: [{ type: 'tool_use', id: 'toolu_1', name: 'get_datetime', input: {} }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'What time is it?' }],
      tools: [toolDef],
    })

    expect(res.toolCalls).toEqual([{ id: 'toolu_1', name: 'get_datetime', arguments: {} }])
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.tools).toEqual([
      { name: toolDef.name, description: toolDef.description, input_schema: toolDef.parameters },
    ])
  })

  it('Anthropic: a tool-result turn is sent as a user message with a tool_result block', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ content: [{ type: 'text', text: 'It is 3pm.' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await generateReply({
      config: config({ provider: 'anthropic', apiKey: 'sk-ant-x' }),
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'What time is it?' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'toolu_1', name: 'get_datetime', arguments: {} }],
        },
        { role: 'tool', toolCallId: 'toolu_1', content: '2026-08-01T15:00:00Z' },
      ],
      tools: [toolDef],
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    const toolResultMsg = body.messages.find(
      (m: { content?: { type: string }[] }) =>
        Array.isArray(m.content) && m.content.some((c) => c.type === 'tool_result'),
    )
    expect(toolResultMsg.role).toBe('user')
    expect(toolResultMsg.content[0]).toEqual({
      type: 'tool_result',
      tool_use_id: 'toolu_1',
      content: '2026-08-01T15:00:00Z',
    })
  })

  it('plain-text callers (no tools passed) are completely unaffected', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: 'Hello!' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReply({
      config: config({ provider: 'openai' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
    })

    expect(res.text).toBe('Hello!')
    expect(res.toolCalls).toBeUndefined()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.tools).toBeUndefined()
  })
})
