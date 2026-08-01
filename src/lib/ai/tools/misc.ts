import type { Tool } from './types'

export const getDatetimeTool: Tool = {
  definition: {
    name: 'get_datetime',
    description: 'Returns the current date and time. Use this instead of guessing when it matters.',
    parameters: { type: 'object', properties: {} },
  },
  async execute() {
    return new Date().toISOString()
  },
}
