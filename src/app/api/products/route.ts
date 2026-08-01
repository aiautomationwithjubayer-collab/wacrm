import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { embedTexts, toVectorLiteral } from '@/lib/ai/embeddings'
import { loadEmbeddingsKey } from '@/lib/ai/config'

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/** Text a product's embedding is computed from — title + description +
 *  category, matching the `fts` generated column's inputs exactly so
 *  lexical and semantic search agree on what "the product" means. */
function embeddingSource(row: { title: string; description?: string | null; category?: string | null }) {
  return [row.title, row.description, row.category].filter(Boolean).join(' ')
}

/** GET /api/products — any member may list the catalog. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { searchParams } = new URL(request.url)
    const category = searchParams.get('category')

    let query = supabase
      .from('products')
      .select('id, title, description, category, price, currency, cta_buttons, is_active, in_stock, stock_quantity, low_stock_threshold, quick_reply_keywords, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })

    if (category) query = query.eq('category', category)

    const { data, error } = await query
    if (error) {
      console.error('[products GET] fetch error:', error)
      return NextResponse.json({ error: 'Failed to load products' }, { status: 500 })
    }
    return NextResponse.json({ products: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/products (admin+) — create a product, embedding it
 *  immediately when the account has an embeddings key so search/image-
 *  match work right away. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (!title) return bad('title is required')

    const row = {
      account_id: accountId,
      created_by: userId,
      title,
      description: typeof body.description === 'string' ? body.description.trim() || null : null,
      category: typeof body.category === 'string' ? body.category.trim() || null : null,
      price: typeof body.price === 'number' ? body.price : 0,
      currency: typeof body.currency === 'string' && body.currency ? body.currency : 'BDT',
      cta_buttons: Array.isArray(body.cta_buttons) ? body.cta_buttons.slice(0, 3) : ['Buy', 'Details'],
      is_active: typeof body.is_active === 'boolean' ? body.is_active : true,
      in_stock: typeof body.in_stock === 'boolean' ? body.in_stock : true,
      stock_quantity: typeof body.stock_quantity === 'number' ? body.stock_quantity : null,
      low_stock_threshold: typeof body.low_stock_threshold === 'number' ? body.low_stock_threshold : null,
      quick_reply_keywords: Array.isArray(body.quick_reply_keywords) ? body.quick_reply_keywords : [],
    }

    const { data: product, error } = await supabase.from('products').insert(row).select('id').single()
    if (error || !product) {
      console.error('[products POST] insert error:', error)
      return NextResponse.json({ error: 'Failed to create product' }, { status: 500 })
    }

    // Best-effort embed — a failed embed leaves the product lexically
    // searchable (FTS) but not semantically, same degrade-gracefully
    // contract as the knowledge base.
    const { key: embeddingsKey } = await loadEmbeddingsKey(supabase, accountId)
    if (embeddingsKey) {
      try {
        const [embedding] = await embedTexts(embeddingsKey, [embeddingSource(row)])
        if (embedding) {
          await supabase.from('products').update({ embedding: toVectorLiteral(embedding) }).eq('id', product.id)
        }
      } catch (err) {
        console.error('[products POST] embedding failed (non-fatal):', err)
      }
    }

    return NextResponse.json({ id: product.id, success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
