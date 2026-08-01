import type { AiConfig } from '../types'
import type { Tool } from './types'
import { sendProductsTool, sendCollectionTool, searchProductsTool, matchProductFromImageTool } from './catalog'
import { placeOrderTool, cancelOrderTool, checkDeliveryStatusTool } from './orders'
import { flagPaymentMentionTool, logComplaintTool, escalateToHumanTool } from './support'
import { getDatetimeTool } from './misc'

/**
 * Builds the tool list for one agent, filtered by the capability flags
 * on `ai_configs` (migration 040) — mirrors the reference's per-flag
 * `@agent.tool` conditional registration. An account with every
 * capability off gets back a truly EMPTY array — `agent-loop.ts`
 * fast-paths an empty tool list straight to `generateReply` with no
 * `tools` param at all, so a non-commerce account's provider request is
 * byte-for-byte what it was before this feature existed. `getDatetimeTool`
 * and `escalateToHumanTool` are cheap and side-effect-light, but they
 * still add a `tools` array to the provider request (a real, if small,
 * behavior change) — so they're only added once at least one real
 * capability is on, never unconditionally.
 */
export function buildToolsForAgent(
  config: Pick<
    AiConfig,
    | 'sendProductCardEnabled'
    | 'sendCollectionEnabled'
    | 'imageProductMatchEnabled'
    | 'placeOrderEnabled'
    | 'complaintHandlingEnabled'
    | 'deliveryStatusLookupEnabled'
  >,
): Tool[] {
  const tools: Tool[] = []

  if (config.sendProductCardEnabled) {
    tools.push(sendProductsTool, searchProductsTool)
  }
  if (config.sendCollectionEnabled) {
    tools.push(sendCollectionTool)
  }
  if (config.imageProductMatchEnabled) {
    tools.push(matchProductFromImageTool)
    if (!config.sendProductCardEnabled) tools.push(searchProductsTool)
  }
  if (config.placeOrderEnabled) {
    tools.push(placeOrderTool, cancelOrderTool)
  }
  if (config.complaintHandlingEnabled) {
    tools.push(logComplaintTool, flagPaymentMentionTool)
  }
  if (config.deliveryStatusLookupEnabled) {
    tools.push(checkDeliveryStatusTool)
  }

  if (tools.length > 0) {
    tools.push(getDatetimeTool, escalateToHumanTool)
  }

  return tools
}
