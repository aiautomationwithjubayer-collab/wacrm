import type { SupabaseClient } from '@supabase/supabase-js'
import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import type { ChatMessage } from './types'

/** Extracts the Meta media id from our proxy URL shape,
 *  `/api/whatsapp/media/{mediaId}` (see media/[mediaId]/route.ts). */
function extractMediaId(mediaUrl: string): string | null {
  const match = mediaUrl.match(/\/api\/whatsapp\/media\/([^/?]+)/)
  return match ? match[1] : null
}

export interface InboundImage {
  dataUri: string
  /** The image's caption, if any (messages.content_text). */
  caption: string | null
}

/**
 * If the most recent message in this conversation is an inbound
 * (customer) image, downloads it via the account's Meta credentials and
 * returns it as a base64 data URI ready to embed as vision input. Meta-
 * only: evolution-api/WaSenderAPI media is already unsupported end-to-
 * end (a separate, pre-existing scope cut), so there's nothing to fetch
 * for those providers. Returns null on anything else — no image, no
 * Meta config, or a download failure — so callers can treat "no vision
 * input available" as a normal, silent case rather than an error.
 */
export async function fetchLatestInboundImage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<InboundImage | null> {
  try {
    const { data: latest } = await db
      .from('messages')
      .select('sender_type, content_type, media_url, content_text')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!latest || latest.sender_type !== 'customer' || latest.content_type !== 'image' || !latest.media_url) {
      return null
    }

    const mediaId = extractMediaId(latest.media_url)
    if (!mediaId) return null

    const { data: metaConfig } = await db
      .from('whatsapp_config')
      .select('phone_number_id, access_token')
      .eq('account_id', accountId)
      .eq('provider', 'meta')
      .maybeSingle()
    if (!metaConfig?.access_token) return null

    const accessToken = decrypt(metaConfig.access_token)
    const { url } = await getMediaUrl({ mediaId, accessToken })
    const { buffer, contentType } = await downloadMedia({ downloadUrl: url, accessToken })

    return { dataUri: `data:${contentType};base64,${buffer.toString('base64')}`, caption: latest.content_text ?? null }
  } catch (err) {
    console.error('[ai vision] failed to fetch inbound image for vision input (non-fatal):', err)
    return null
  }
}

/**
 * Appends the customer's most recent photo as a new trailing `user`
 * turn. `buildConversationContext` only fetches `content_type='text'`
 * rows, so an image-only inbound (no caption) never appears in
 * `messages` at all — appending a NEW turn (rather than trying to merge
 * into whatever the last text message happens to be) is what correctly
 * represents "the customer's most recent message was this photo",
 * including when it has no caption and/or the previous turn was the
 * business's own reply.
 */
export function appendInboundImage(
  messages: ChatMessage[],
  image: InboundImage,
): ChatMessage[] {
  return [
    ...messages,
    {
      role: 'user',
      content: [
        ...(image.caption ? [{ type: 'text' as const, text: image.caption }] : []),
        { type: 'image_url' as const, url: image.dataUri },
      ],
    },
  ]
}
