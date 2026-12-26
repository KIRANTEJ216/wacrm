import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from '@/lib/flows/meta-send'
import { loadCatalogContent, loadCatalogSettings } from './load'
import {
  buildReply,
  decodeTarget,
  isCatalogReplyId,
  matchText,
  type CatalogReply,
  type CatalogTarget,
} from './menu'
import type { Catalog } from './types'

// Answers customers with the account's services and products. Called from
// the WhatsApp webhook; like the Flow runner it never throws, and returns
// whether it took the message so nothing else replies to it as well.

interface Recipient {
  accountId: string
  /** WhatsApp config owner — audit columns only. */
  userId: string
  contactId: string
  conversationId: string
}

async function loadEnabledCatalog(accountId: string): Promise<Catalog | null> {
  const db = supabaseAdmin()
  const settings = await loadCatalogSettings(db, accountId)
  if (!settings.enabled) return null
  return { settings, ...(await loadCatalogContent(db, accountId)) }
}

async function send(to: Recipient, { imageUrl, message }: CatalogReply): Promise<void> {
  if (imageUrl) {
    try {
      await engineSendMedia({ ...to, kind: 'image', link: imageUrl })
    } catch (err) {
      // The details matter more than the photo.
      console.error('[catalog] photo not sent, continuing:', err)
    }
  }
  if (message.kind === 'text') {
    await engineSendText({ ...to, text: message.body })
  } else if (message.kind === 'buttons') {
    await engineSendInteractiveButtons({
      ...to,
      bodyText: message.body,
      buttons: message.buttons,
    })
  } else {
    await engineSendInteractiveList({
      ...to,
      bodyText: message.body,
      buttonLabel: message.button_label,
      sections: message.sections,
    })
  }
}

async function reply(to: Recipient, catalog: Catalog, target: CatalogTarget): Promise<boolean> {
  const built = buildReply(catalog, target)
  if (!built) return false
  try {
    await send(to, built)
  } catch (err) {
    // Still "taken": the message may have reached WhatsApp before the
    // failure, and a second bot answering would double-text the customer.
    console.error('[catalog] reply failed:', err)
  }
  return true
}

/** The customer tapped a button or row on one of our catalog messages. */
export async function dispatchCatalogTap(
  args: Recipient & { replyId: string | null },
): Promise<boolean> {
  const { replyId, ...to } = args
  if (!isCatalogReplyId(replyId)) return false
  try {
    const catalog = await loadEnabledCatalog(to.accountId)
    return catalog ? await reply(to, catalog, decodeTarget(replyId)) : false
  } catch (err) {
    console.error('[catalog] tap failed:', err)
    return false
  }
}

/**
 * The customer wrote to us and no Flow or waiting automation took it.
 * Shows the menu on their first message ever, or when the message is a
 * menu keyword or the name of a category or item. Stands down when a
 * teammate owns the chat, or an automation has already answered.
 */
export async function dispatchTextToCatalog(
  args: Recipient & { text: string; isFirstInboundMessage: boolean; receivedAt: string },
): Promise<boolean> {
  const { text, isFirstInboundMessage, receivedAt, ...to } = args
  try {
    const catalog = await loadEnabledCatalog(to.accountId)
    if (!catalog) return false
    const target =
      matchText(catalog, text) ?? (isFirstInboundMessage ? { screen: 'home' as const } : null)
    if (!target) return false

    const db = supabaseAdmin()
    const [conversation, answered] = await Promise.all([
      db
        .from('conversations')
        .select('assigned_agent_id')
        .eq('id', to.conversationId)
        .eq('account_id', to.accountId)
        .maybeSingle(),
      db
        .from('messages')
        .select('id')
        .eq('conversation_id', to.conversationId)
        .eq('sender_type', 'bot')
        .gte('created_at', receivedAt)
        .limit(1),
    ])
    if (conversation.error || answered.error) {
      throw new Error((conversation.error ?? answered.error)!.message)
    }
    if (!conversation.data || conversation.data.assigned_agent_id) return false
    if (answered.data && answered.data.length > 0) return false

    return await reply(to, catalog, target)
  } catch (err) {
    console.error('[catalog] dispatch failed:', err)
    return false
  }
}
