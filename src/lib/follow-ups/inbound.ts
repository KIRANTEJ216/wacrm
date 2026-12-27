import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadAiConfig } from '@/lib/ai/config'
import { buildConversationContext } from '@/lib/ai/context'
import { generateReply } from '@/lib/ai/generate'
import { logAiUsage } from '@/lib/ai/usage'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { detectionInput, detectionPrompt, optOutIntent, parseDetection, worthChecking } from './detect'
import { fillMessage } from './message'
import type { FollowUpSettings } from './types'

const CONTEXT_MESSAGES = 8

interface InboundArgs {
  accountId: string
  contactId: string
  conversationId: string
  text: string
  receivedAt: string
}

/**
 * Follow-ups' view of a customer message: opt-outs, stop-on-reply, then
 * promise detection. Called last in the webhook and never throws, so it can't
 * affect the inbox, flows, automations or AI replies.
 */
export async function handleInboundForFollowUps(args: InboundArgs): Promise<void> {
  const { accountId, contactId } = args
  const text = args.text.trim()
  try {
    const db = supabaseAdmin()
    // STOP also covers broadcasts and lead replies, so it counts even while
    // Follow-ups are switched off.
    const intent = optOutIntent(text)
    if (intent === 'out') {
      const { error: optOutError } = await db
        .from('follow_up_opt_outs')
        .upsert({ account_id: accountId, contact_id: contactId }, { onConflict: 'account_id,contact_id' })
      if (optOutError) throw optOutError
      await db
        .from('follow_ups')
        .update({ status: 'cancelled', reason: 'opted_out', updated_at: new Date().toISOString() })
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .in('status', ['suggested', 'scheduled'])
      return
    }
    if (intent === 'in') {
      await db.from('follow_up_opt_outs').delete().eq('account_id', accountId).eq('contact_id', contactId)
    }

    const { data, error } = await db
      .from('follow_up_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error || !data) return
    const settings = data as FollowUpSettings
    if (!settings.is_enabled) return

    const { error: stopError } = await db.rpc('stop_follow_ups_on_reply', {
      p_contact: contactId,
      p_reply_at: args.receivedAt,
    })
    // The sender checks for replies again before every send.
    if (stopError) console.error('[follow-ups] stop on reply failed:', stopError)

    if (settings.detect_promises && worthChecking(text)) await detectPromise(settings, args, text)
  } catch (err) {
    console.error('[follow-ups] inbound handling failed:', err)
  }
}

async function detectPromise(settings: FollowUpSettings, args: InboundArgs, text: string): Promise<void> {
  const { accountId, contactId, conversationId } = args
  const db = supabaseAdmin()
  const config = await loadAiConfig(accountId)
  if (!config) return
  if (!checkRateLimit(`ai-follow-up:${accountId}`, RATE_LIMITS.aiFollowUpAccount).success) {
    console.warn(`[follow-ups] account ${accountId} hit the detection rate limit; skipping a message.`)
    return
  }

  const now = new Date()
  const history = await buildConversationContext(db, conversationId, CONTEXT_MESSAGES)
  const { text: answer, usage } = await generateReply({
    config,
    systemPrompt: detectionPrompt(now, settings.timezone),
    messages: [{ role: 'user', content: detectionInput(history, text) }],
  })
  await logAiUsage(db, {
    accountId,
    conversationId,
    mode: 'follow_up',
    provider: config.provider,
    model: config.model,
    usage,
  })

  const promise = parseDetection(answer, {
    now,
    timeZone: settings.timezone,
    defaultTime: settings.send_time.slice(0, 5),
  })
  if (!promise) return

  const [{ data: open }, { data: contact }] = await Promise.all([
    db
      .from('follow_ups')
      .select('due_at')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .in('status', ['suggested', 'scheduled'])
      .maybeSingle(),
    db.from('contacts').select('name').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
  ])
  // The customer repeated a date that is already on the list.
  if (open && new Date(open.due_at as string).getTime() === promise.dueAt.getTime()) return

  const { error } = await db.rpc('create_follow_up', {
    p_account: accountId,
    p_contact: contactId,
    p_conversation: conversationId,
    p_source: 'promise',
    p_kind: promise.kind,
    p_topic: promise.topic,
    p_quote: Array.from(text).slice(0, 500).join(''),
    p_message: fillMessage(settings.message_text, contact?.name as string | null, promise.topic),
    p_due: promise.dueAt.toISOString(),
    p_status: settings.auto_send ? 'scheduled' : 'suggested',
    p_user: null,
  })
  if (error) throw error
}
