import { describe, it, expect, vi, afterEach } from 'vitest'
import { runAgentTurn } from './agent-loop'
import type { AiConfig } from './types'
import type { Tool, ToolContext } from './tools/types'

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

const CTX: ToolContext = {
  db: {} as never,
  accountId: 'acc-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  embeddingsApiKey: null,
}

function okResponse(json: unknown): Response {
  return { ok: true, status: 200, json: async () => json } as unknown as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('runAgentTurn', () => {
  it('with no tools, is exactly one generateReply call (today\'s plain-text behavior)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({ choices: [{ message: { content: 'Hello!' } }] }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await runAgentTurn({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: [],
      toolCtx: CTX,
    })

    expect(result.text).toBe('Hello!')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('executes a tool call, feeds the result back, and returns the final text', async () => {
    let call = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      call++
      if (call === 1) {
        return okResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'call_1', function: { name: 'echo', arguments: '{"msg":"hi"}' } }],
              },
            },
          ],
        })
      }
      return okResponse({ choices: [{ message: { content: 'Done: hi' } }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const echoTool: Tool = {
      definition: { name: 'echo', description: 'echoes msg', parameters: { type: 'object', properties: {} } },
      async execute(args) {
        return `echoed: ${(args as { msg: string }).msg}`
      },
    }

    const result = await runAgentTurn({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'say hi' }],
      tools: [echoTool],
      toolCtx: CTX,
    })

    expect(result.text).toBe('Done: hi')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // Second call's body includes the tool-result turn.
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    const toolMsg = secondBody.messages.find((m: { role: string }) => m.role === 'tool')
    expect(toolMsg.content).toBe('echoed: hi')
  })

  it('a tool that throws surfaces an error string instead of crashing the turn', async () => {
    let call = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      call++
      if (call === 1) {
        return okResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'call_1', function: { name: 'boom', arguments: '{}' } }],
              },
            },
          ],
        })
      }
      return okResponse({ choices: [{ message: { content: 'Sorry, something went wrong.' } }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const boomTool: Tool = {
      definition: { name: 'boom', description: 'always throws', parameters: { type: 'object', properties: {} } },
      async execute() {
        throw new Error('kaboom')
      },
    }

    const result = await runAgentTurn({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'trigger it' }],
      tools: [boomTool],
      toolCtx: CTX,
    })

    expect(result.text).toBe('Sorry, something went wrong.')
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    const toolMsg = secondBody.messages.find((m: { role: string }) => m.role === 'tool')
    expect(toolMsg.content).toBe('Error executing tool: kaboom')
  })

  it('stops at MAX_TOOL_ROUNDS instead of looping forever', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [{ id: 'call_x', function: { name: 'loop_tool', arguments: '{}' } }],
            },
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const loopTool: Tool = {
      definition: { name: 'loop_tool', description: 'never satisfies the model', parameters: { type: 'object', properties: {} } },
      async execute() {
        return 'still not enough info'
      },
    }

    const result = await runAgentTurn({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'go' }],
      tools: [loopTool],
      toolCtx: CTX,
    })

    // 5 rounds, one fetch per round, never a final-text response.
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(result.handoff).toBe(true)
    expect(result.text.length).toBeGreaterThan(0)
  })

  it('a hallucinated tool name (not in the registered set) surfaces as an error, not a crash', async () => {
    let call = 0
    const fetchMock = vi.fn().mockImplementation(async () => {
      call++
      if (call === 1) {
        return okResponse({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'call_1', function: { name: 'nonexistent_tool', arguments: '{}' } }],
              },
            },
          ],
        })
      }
      return okResponse({ choices: [{ message: { content: 'ok, let me try something else' } }] })
    })
    vi.stubGlobal('fetch', fetchMock)

    const realTool: Tool = {
      definition: { name: 'real_tool', description: 'a real tool', parameters: { type: 'object', properties: {} } },
      async execute() {
        return 'should not be called'
      },
    }

    const result = await runAgentTurn({
      config: config(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [realTool],
      toolCtx: CTX,
    })

    expect(result.text).toBe('ok, let me try something else')
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body)
    const toolMsg = secondBody.messages.find((m: { role: string }) => m.role === 'tool')
    expect(toolMsg.content).toBe('Error executing tool: unknown tool "nonexistent_tool"')
  })
})
