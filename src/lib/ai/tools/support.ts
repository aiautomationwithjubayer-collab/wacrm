import { asRecord, optionalString, requireString, type Tool } from './types'

const AMOUNT_TYPES = ['full', 'advance', 'half'] as const
const COMPLAINT_TYPES = ['wrong_product', 'damaged_product', 'missing_item', 'delivery_issue', 'other'] as const

export const flagPaymentMentionTool: Tool = {
  definition: {
    name: 'flag_payment_mention',
    description:
      "If the customer says they've paid, or mentions a full/advance/half payment, call this — you must " +
      'NEVER call place_order or tell them the order is confirmed based on that alone. Relay this tool\'s ' +
      'reply verbatim. Only a human-verified payment counts.',
    parameters: {
      type: 'object',
      properties: {
        amount_type: { type: 'string', enum: [...AMOUNT_TYPES] },
        note: { type: 'string' },
      },
      required: ['amount_type'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const amountType = requireString(rec, 'amount_type')
    if (!(AMOUNT_TYPES as readonly string[]).includes(amountType)) {
      throw new Error(`amount_type must be one of: ${AMOUNT_TYPES.join(', ')}`)
    }
    const note = optionalString(rec, 'note') ?? null

    await ctx.db.from('payment_verification_logs').insert({
      account_id: ctx.accountId,
      conversation_id: ctx.conversationId,
      amount_type: amountType,
      note,
    })

    return "Thanks for letting us know — we've flagged this for our team to verify. We'll confirm your order as soon as the payment is verified."
  },
}

export const logComplaintTool: Tool = {
  definition: {
    name: 'log_complaint',
    description:
      'For any complaint (wrong product, damaged product, missing item, delivery issue), call this and ' +
      "relay its reply verbatim — don't try to resolve or promise a refund/replacement yourself.",
    parameters: {
      type: 'object',
      properties: {
        complaint_type: { type: 'string', enum: [...COMPLAINT_TYPES] },
        description: { type: 'string' },
      },
      required: ['complaint_type', 'description'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const complaintType = requireString(rec, 'complaint_type')
    if (!(COMPLAINT_TYPES as readonly string[]).includes(complaintType)) {
      throw new Error(`complaint_type must be one of: ${COMPLAINT_TYPES.join(', ')}`)
    }
    const description = requireString(rec, 'description')

    const { data } = await ctx.db
      .from('complaint_logs')
      .insert({
        account_id: ctx.accountId,
        conversation_id: ctx.conversationId,
        complaint_type: complaintType,
        description,
      })
      .select('id')
      .single()

    return `Thanks for letting us know — I've logged this (ref ${data?.id ?? 'n/a'}) and our team will follow up with you shortly.`
  },
}

export const escalateToHumanTool: Tool = {
  definition: {
    name: 'escalate_to_human',
    description:
      'Hand this conversation off to a human agent when you cannot confidently help — the customer ' +
      'explicitly asks for a human, is upset, or the request needs information you do not have.',
    parameters: {
      type: 'object',
      properties: { reason: { type: 'string' } },
      required: ['reason'],
    },
  },
  async execute(args) {
    const rec = asRecord(args)
    const reason = requireString(rec, 'reason')
    // The actual handoff (pausing auto-reply, assigning to a human) is
    // driven by the HANDOFF_SENTINEL path in auto-reply.ts, same as
    // today — this tool exists so the model has an explicit, named way
    // to request it mid-tool-loop rather than only via final text.
    return `HANDOFF_REQUESTED: ${reason}`
  },
}
