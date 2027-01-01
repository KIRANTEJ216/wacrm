import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadAccountMetaCredentials } from '@/lib/flows/meta-send'
import { canSendFreeText } from '@/lib/follow-ups/dispatch'
import { persistBotMessage, resolveEngineRecipient, sendWithPhoneVariants } from './engine-send'
import { sendCtaUrl, sendMediaMessage, sendTemplateMessage, sendTextMessage } from './meta-api'
import { resolveTemplateRow, templateContentText } from './template-body'
import { bodyVariableCount } from './utility-template'

// One message to one customer about their own business with us: a quotation,
// a payment request, a reminder. Written freely while the 24-hour window is
// open, and as an approved template after that.

interface Document {
  /** Our own storage address; Meta gets a signed copy. */
  url: string
  fileName: string
}

export interface CustomerMessage {
  accountId: string
  contactId: string
  conversationId: string
  text: string
  /** A link, shown as a button when Meta allows it (https only), else under the text. */
  button?: { label: string; url: string }
  document?: Document
  template: {
    name: string | null
    language: string | null
    /** In the order of {{1}}, {{2}}…; a template may use only the first few. */
    values: string[]
  }
}

/** 'no_template' means nothing was sent: the window is closed and no usable template is chosen. */
export async function sendCustomerMessage(message: CustomerMessage): Promise<'sent' | 'no_template'> {
  const db = supabaseAdmin()
  const { accountId, conversationId, button, document } = message
  const text = button ? `${message.text}\n${button.url}` : message.text
  const { data: conversation, error } = await db
    .from('conversations')
    .select('last_inbound_at')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .single()
  if (error) throw new Error(error.message)

  const open = canSendFreeText(conversation.last_inbound_at as string | null, new Date())
  const template = message.template
  const row =
    !open && template.name
      ? (await resolveTemplateRow(db, accountId, template.name, template.language)).row
      : null
  if (!open && !row) return 'no_template'

  const recipient = await resolveEngineRecipient(db, message)
  const creds = await loadAccountMetaCredentials(db, accountId)
  // A line break or a run of spaces makes Meta refuse the whole template.
  const values = row
    ? template.values.slice(0, bodyVariableCount(row)).map((v) => v.replace(/\s+/g, ' ').trim() || '-')
    : []

  const messageId = await sendWithPhoneVariants(db, recipient, async (to) => {
    const base = { ...creds, to }
    if (row) {
      const sent = await sendTemplateMessage({
        ...base,
        accountId,
        templateName: row.name,
        language: row.language ?? undefined,
        template: row,
        messageParams: {
          body: values,
          ...(document && { headerMediaUrl: document.url, headerFileName: document.fileName }),
        },
      })
      return sent.messageId
    }
    if (document) {
      const sent = await sendMediaMessage({
        ...base,
        accountId,
        kind: 'document',
        link: document.url,
        caption: text,
        filename: document.fileName,
      })
      return sent.messageId
    }
    if (button?.url.startsWith('https://')) {
      return (await sendCtaUrl({ ...base, bodyText: message.text, buttonText: button.label, url: button.url })).messageId
    }
    return (await sendTextMessage({ ...base, text })).messageId
  })

  const shown = row ? (templateContentText(row, values) ?? text) : text
  await persistBotMessage(db, {
    accountId,
    conversationId,
    row: {
      content_type: row ? 'template' : document ? 'document' : 'text',
      content_text: shown,
      media_url: document?.url ?? null,
      template_name: row?.name ?? null,
      message_id: messageId,
      status: 'sent',
    },
    lastMessageText: shown,
  })
  return 'sent'
}
