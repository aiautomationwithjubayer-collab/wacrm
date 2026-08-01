import { generateReply, type GenerateArgs } from './generate'
import { MAX_TOOL_ROUNDS } from './defaults'
import type { ChatMessage, GenerateResult } from './types'
import type { Tool, ToolContext } from './tools/types'

export interface RunAgentTurnArgs extends Omit<GenerateArgs, 'tools'> {
  tools: Tool[]
  toolCtx: ToolContext
}

/**
 * Drives the tool-call/tool-result round trip: call the provider with
 * `tools`; if it requests tool calls, execute each locally and feed the
 * results back as `tool` turns, then call again; repeat until the model
 * returns plain text or `MAX_TOOL_ROUNDS` is reached. When `tools` is
 * empty (every capability off for this account), this is exactly one
 * call to `generateReply` — today's plain-text behavior, unchanged.
 *
 * A tool that throws never crashes the turn: its error message becomes
 * the tool's string result (`"Error executing tool: {message}"`),
 * matching the reference implementation's swallow-and-report behavior
 * so the model can react (apologize, try something else) instead of the
 * whole reply failing.
 */
export async function runAgentTurn(args: RunAgentTurnArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages: initialMessages, tools, toolCtx } = args

  if (tools.length === 0) {
    return generateReply({ config, systemPrompt, messages: initialMessages })
  }

  const toolDefs = tools.map((t) => t.definition)
  const toolByName = new Map(tools.map((t) => [t.definition.name, t]))
  const messages: ChatMessage[] = [...initialMessages]
  let lastResult: GenerateResult | null = null

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await generateReply({
      config,
      systemPrompt,
      messages,
      tools: toolDefs,
    })
    lastResult = result

    if (!result.toolCalls || result.toolCalls.length === 0) {
      return result
    }

    messages.push({
      role: 'assistant',
      content: result.text ?? '',
      toolCalls: result.toolCalls,
    })

    for (const call of result.toolCalls) {
      const tool = toolByName.get(call.name)
      let resultText: string
      if (!tool) {
        resultText = `Error executing tool: unknown tool "${call.name}"`
      } else {
        try {
          resultText = await tool.execute(call.arguments, toolCtx)
        } catch (err) {
          resultText = `Error executing tool: ${err instanceof Error ? err.message : String(err)}`
        }
      }
      messages.push({ role: 'tool', toolCallId: call.id, content: resultText })
    }
  }

  // Cap-out: return whatever text the model last produced (often empty,
  // since a cap-out means it kept requesting tools instead of replying),
  // or a generic handoff-flavored fallback if it never produced any.
  return {
    text: lastResult?.text?.trim() || "I'll have someone follow up with you shortly.",
    handoff: !lastResult?.text?.trim(),
    usage: lastResult?.usage ?? null,
  }
}
