import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { embedTexts, toVectorLiteral } from '@/lib/ai/embeddings'
import { loadEmbeddingsKey } from '@/lib/ai/config'

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

function embeddingSource(row: { title: string; description?: string | null; category?: string | null }) {
  return [row.title, row.description, row.category].filter(Boolean).join(' ')
}

/** GET /api/products/[id] */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('agent')
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('account_id', accountId)
      .eq('id', id)
      .maybeSingle()
    if (error) {
      console.error('[products/[id] GET] fetch error:', error)
      return NextResponse.json({ error: 'Failed to load product' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Product not found' }, { status: 404 })
    return NextResponse.json({ product: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH /api/products/[id] (admin+) — re-embeds when title/description/
 *  category changed, so search stays accurate. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return bad('Invalid request body')

    const patch: Record<string, unknown> = {}
    for (const key of [
      'title', 'description', 'category', 'price', 'currency', 'cta_buttons',
      'is_active', 'in_stock', 'stock_quantity', 'low_stock_threshold', 'quick_reply_keywords',
    ]) {
      if (key in body) patch[key] = body[key]
    }
    if (Object.keys(patch).length === 0) return bad('No fields to update')

    const { data: updated, error } = await supabase
      .from('products')
      .update(patch)
      .eq('account_id', accountId)
      .eq('id', id)
      .select('id, title, description, category')
      .maybeSingle()

    if (error) {
      console.error('[products/[id] PATCH] update error:', error)
      return NextResponse.json({ error: 'Failed to update product' }, { status: 500 })
    }
    if (!updated) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

    const searchableFieldsChanged = ['title', 'description', 'category'].some((k) => k in patch)
    if (searchableFieldsChanged) {
      const { key: embeddingsKey } = await loadEmbeddingsKey(supabase, accountId)
      if (embeddingsKey) {
        try {
          const [embedding] = await embedTexts(embeddingsKey, [embeddingSource(updated)])
          if (embedding) {
            await supabase.from('products').update({ embedding: toVectorLiteral(embedding) }).eq('id', id)
          }
        } catch (err) {
          console.error('[products/[id] PATCH] re-embedding failed (non-fatal):', err)
        }
      }
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** DELETE /api/products/[id] (admin+) */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase.from('products').delete().eq('account_id', accountId).eq('id', id)
    if (error) {
      console.error('[products/[id] DELETE] delete error:', error)
      return NextResponse.json({ error: 'Failed to delete product' }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
