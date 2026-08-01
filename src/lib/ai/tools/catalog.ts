import { embedTexts, toVectorLiteral } from '../embeddings'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { asRecord, optionalString, type Tool, type ToolContext } from './types'

interface ProductRow {
  id: string
  title: string
  description: string | null
  category: string | null
  price: number
  currency: string
  cta_buttons: string[]
  in_stock: boolean
}

function formatProduct(p: ProductRow): string {
  const stock = p.in_stock ? '' : ' (out of stock)'
  const desc = p.description ? ` — ${p.description}` : ''
  return `*${p.title}*${desc}\n${p.price} ${p.currency}${stock}`
}

async function fetchProductsByIds(ctx: ToolContext, ids: string[]): Promise<ProductRow[]> {
  const { data } = await ctx.db
    .from('products')
    .select('id, title, description, category, price, currency, cta_buttons, in_stock')
    .eq('account_id', ctx.accountId)
    .in('id', ids)
  return (data ?? []) as ProductRow[]
}

async function sendText(ctx: ToolContext, text: string): Promise<void> {
  await sendMessageToConversation(ctx.db, ctx.accountId, {
    conversationId: ctx.conversationId,
    messageType: 'text',
    contentText: text,
  })
}

export const sendProductsTool: Tool = {
  definition: {
    name: 'send_products',
    description:
      'Send one or more specific products to the customer as a WhatsApp message, by product id. ' +
      'Use this whenever the customer names or asks about specific product(s).',
    parameters: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, description: 'Product ids to send.' },
      },
      required: ['ids'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const ids = Array.isArray(rec.ids) ? rec.ids.filter((v): v is string => typeof v === 'string') : []
    if (ids.length === 0) throw new Error('"ids" must be a non-empty array of product ids')

    const products = await fetchProductsByIds(ctx, ids)
    if (products.length === 0) return 'No matching products found for those ids.'

    await sendText(ctx, products.map(formatProduct).join('\n\n'))
    return `Sent ${products.length} product(s) to the customer: ${products.map((p) => p.title).join(', ')}.`
  },
}

export const sendCollectionTool: Tool = {
  definition: {
    name: 'send_collection',
    description:
      'Show the customer a carousel-style overview: one representative in-stock product per ' +
      'category. Use this when the customer asks to see everything / all collections / what you sell, ' +
      'rather than naming one specific product.',
    parameters: { type: 'object', properties: {} },
  },
  async execute(_args, ctx) {
    const { data } = await ctx.db
      .from('products')
      .select('id, title, description, category, price, currency, cta_buttons, in_stock')
      .eq('account_id', ctx.accountId)
      .eq('is_active', true)
      .eq('in_stock', true)
      .order('created_at', { ascending: false })

    const rows = (data ?? []) as ProductRow[]
    if (rows.length === 0) return 'The catalog is empty — nothing to show yet.'

    // One representative product per category (first seen wins), plus
    // every product that has no category at all.
    const perCategory = new Map<string, ProductRow>()
    for (const p of rows) {
      const key = p.category ?? `__none__${p.id}`
      if (!perCategory.has(key)) perCategory.set(key, p)
    }
    const representatives = Array.from(perCategory.values())

    await sendText(ctx, representatives.map(formatProduct).join('\n\n'))
    return `Sent a collection overview covering ${representatives.length} categories/products.`
  },
}

export const searchProductsTool: Tool = {
  definition: {
    name: 'search_products',
    description:
      'Search the product catalog by free-text query. Use this when the catalog is large and you ' +
      "need to find candidate products before calling send_products, rather than guessing ids.",
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What the customer is looking for.' } },
      required: ['query'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const query = optionalString(rec, 'query')
    if (!query) throw new Error('"query" is required')

    const matches = await searchProducts(ctx, query, 5)
    if (matches.length === 0) return 'No matching products found.'
    return matches
      .map((m) => `${m.id}: ${m.title}${m.description ? ' — ' + m.description : ''}`)
      .join('\n')
  },
}

interface ProductMatch {
  id: string
  title: string
  description: string | null
}

/** Hybrid search shared by `search_products` and image matching —
 *  semantic when the account has an embeddings key, lexical otherwise.
 *  Mirrors `retrieveKnowledge`'s degrade-gracefully behavior exactly. */
export async function searchProducts(
  ctx: ToolContext,
  query: string,
  limit: number,
  candidateIds?: string[],
): Promise<ProductMatch[]> {
  if (ctx.embeddingsApiKey) {
    try {
      const [queryEmbedding] = await embedTexts(ctx.embeddingsApiKey, [query])
      if (queryEmbedding) {
        const { data, error } = await ctx.db.rpc('match_products_semantic', {
          p_account_id: ctx.accountId,
          p_query_embedding: toVectorLiteral(queryEmbedding),
          p_match_count: limit,
          p_candidate_ids: candidateIds ?? null,
        })
        if (!error && Array.isArray(data) && data.length > 0) {
          return data as ProductMatch[]
        }
      }
    } catch (err) {
      console.error('[ai tools] semantic product search failed, falling back to FTS:', err)
    }
  }

  const { data } = await ctx.db.rpc('match_products_fts', {
    p_account_id: ctx.accountId,
    p_query: query,
    p_match_count: limit,
  })
  const rows = (Array.isArray(data) ? data : []) as ProductMatch[]
  return candidateIds ? rows.filter((r) => candidateIds.includes(r.id)) : rows
}

const IMAGE_MATCH_THRESHOLD = 0.55 // cosine similarity; below this = NO_MATCH

export const matchProductFromImageTool: Tool = {
  definition: {
    name: 'match_product_from_image',
    description:
      "When the customer sends their own photo/screenshot of a product (not asking you to send one), " +
      'first describe in your own reasoning what it shows (color/pattern/shape/category), then call this ' +
      'with that description and the candidate product ids from search_products/the catalog that look ' +
      'plausible. Never tell the customer it matches or does not match a product without calling this ' +
      'first — if it returns NO_MATCH, reply with exactly that text, verbatim, nothing added.',
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'What the photo shows, in your own words.' },
        candidate_product_ids: { type: 'array', items: { type: 'string' } },
      },
      required: ['description'],
    },
  },
  async execute(args, ctx) {
    const rec = asRecord(args)
    const description = optionalString(rec, 'description')
    if (!description) throw new Error('"description" is required')
    const candidateIds = Array.isArray(rec.candidate_product_ids)
      ? rec.candidate_product_ids.filter((v): v is string => typeof v === 'string')
      : undefined

    const matches = await searchProducts(ctx, description, 1, candidateIds)
    const best = matches[0]

    // similarity = 1 - cosine distance; searchProducts returns distance
    // only from the semantic path (fts path has no comparable score, so
    // treat any FTS-only hit as a low-confidence match).
    const confidence = 'distance' in (best ?? {}) ? 1 - (best as unknown as { distance: number }).distance : 0.5

    await ctx.db.from('image_match_logs').insert({
      account_id: ctx.accountId,
      contact_id: ctx.contactId,
      description,
      matched_product_id: best && confidence >= IMAGE_MATCH_THRESHOLD ? best.id : null,
      confidence: best ? confidence : null,
    })

    if (!best || confidence < IMAGE_MATCH_THRESHOLD) {
      return `NO_MATCH (confidence=${confidence.toFixed(2)})`
    }
    return `MATCH: ${best.title} (id=${best.id}, confidence=${confidence.toFixed(2)})`
  },
}
