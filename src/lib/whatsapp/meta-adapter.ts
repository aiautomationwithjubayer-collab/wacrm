/**
 * Wraps `meta-api.ts` behind the generic `WhatsAppProvider` interface.
 *
 * `meta-api.ts` itself is untouched — every existing call site (config
 * route, send/broadcast/react/media/template routes, flows/automations
 * senders) keeps importing it directly for anything beyond text/media
 * send (templates, reactions, interactive, registration). Only net-new
 * provider-agnostic code paths use this factory.
 */

import { sendMediaMessage, sendTextMessage } from './meta-api'
import type { SendMediaArgs, SendResult, SendTextArgs, WhatsAppProvider } from './provider'

export interface MetaProviderCredentials {
  phoneNumberId: string
  accessToken: string
}

export function createMetaProvider(creds: MetaProviderCredentials): WhatsAppProvider {
  const { phoneNumberId, accessToken } = creds

  return {
    async sendText({ to, text }: SendTextArgs): Promise<SendResult> {
      const { messageId } = await sendTextMessage({ phoneNumberId, accessToken, to, text })
      return { providerMessageId: messageId }
    },

    async sendMedia({ to, mediaKind, mediaUrl, caption }: SendMediaArgs): Promise<SendResult> {
      const { messageId } = await sendMediaMessage({
        phoneNumberId,
        accessToken,
        to,
        kind: mediaKind,
        link: mediaUrl,
        caption,
      })
      return { providerMessageId: messageId }
    },
  }
}
