import { describe, it, expect } from 'vitest'
import { buildToolsForAgent } from './registry'

const ALL_OFF = {
  sendProductCardEnabled: false,
  sendCollectionEnabled: false,
  imageProductMatchEnabled: false,
  placeOrderEnabled: false,
  complaintHandlingEnabled: false,
  deliveryStatusLookupEnabled: false,
}

describe('buildToolsForAgent', () => {
  it('returns a truly empty array when every capability is off', () => {
    const tools = buildToolsForAgent(ALL_OFF)
    expect(tools).toEqual([])
  })

  it('adds send_products + search_products + the unconditional tools when sendProductCardEnabled is on', () => {
    const tools = buildToolsForAgent({ ...ALL_OFF, sendProductCardEnabled: true })
    const names = tools.map((t) => t.definition.name)
    expect(names).toContain('send_products')
    expect(names).toContain('search_products')
    expect(names).toContain('get_datetime')
    expect(names).toContain('escalate_to_human')
  })

  it('does not duplicate search_products when both catalog capabilities are on', () => {
    const tools = buildToolsForAgent({
      ...ALL_OFF,
      sendProductCardEnabled: true,
      imageProductMatchEnabled: true,
    })
    const names = tools.map((t) => t.definition.name)
    expect(names.filter((n) => n === 'search_products')).toHaveLength(1)
  })

  it('adds place_order + cancel_order when placeOrderEnabled is on', () => {
    const tools = buildToolsForAgent({ ...ALL_OFF, placeOrderEnabled: true })
    const names = tools.map((t) => t.definition.name)
    expect(names).toContain('place_order')
    expect(names).toContain('cancel_order')
  })

  it('adds log_complaint + flag_payment_mention when complaintHandlingEnabled is on', () => {
    const tools = buildToolsForAgent({ ...ALL_OFF, complaintHandlingEnabled: true })
    const names = tools.map((t) => t.definition.name)
    expect(names).toContain('log_complaint')
    expect(names).toContain('flag_payment_mention')
  })

  it('adds check_delivery_status when deliveryStatusLookupEnabled is on', () => {
    const tools = buildToolsForAgent({ ...ALL_OFF, deliveryStatusLookupEnabled: true })
    expect(tools.map((t) => t.definition.name)).toContain('check_delivery_status')
  })

  it('every registered tool has a name/description/parameters JSON-schema shape', () => {
    const tools = buildToolsForAgent({
      sendProductCardEnabled: true,
      sendCollectionEnabled: true,
      imageProductMatchEnabled: true,
      placeOrderEnabled: true,
      complaintHandlingEnabled: true,
      deliveryStatusLookupEnabled: true,
    })
    for (const tool of tools) {
      expect(tool.definition.name).toBeTruthy()
      expect(tool.definition.description).toBeTruthy()
      expect(tool.definition.parameters).toHaveProperty('type', 'object')
    }
    // Every distinct tool name across the full set — no accidental
    // duplicate registrations even with everything on.
    const names = tools.map((t) => t.definition.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
