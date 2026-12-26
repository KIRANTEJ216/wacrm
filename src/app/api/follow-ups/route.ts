import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadStats } from '@/lib/follow-ups/dispatch'
import { parseNewFollowUp } from '@/lib/follow-ups/validate'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('FollowUps.errors')

const COLUMNS =
  'id, account_id, contact_id, conversation_id, source, kind, topic, quote, message_text, due_at, status, reason, error, created_by, sent_at, created_at, updated_at, contact:contacts(name, phone, wa_username)'
const OPEN_LIMIT = 200
const HISTORY_LIMIT = 50

/** GET /api/follow-ups — open list, recent history and the live report numbers. Any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const list = (statuses: string[]) =>
      supabase.from('follow_ups').select(COLUMNS).eq('account_id', accountId).in('status', statuses)
    const [open, history, report, stats] = await Promise.all([
      list(['suggested', 'failed', 'scheduled', 'sending']).order('due_at').limit(OPEN_LIMIT),
      list(['sent', 'done', 'cancelled']).order('updated_at', { ascending: false }).limit(HISTORY_LIMIT),
      supabase
        .from('follow_up_reports')
        .select('report_date, status, error')
        .eq('account_id', accountId)
        .order('report_date', { ascending: false })
        .limit(1)
        .maybeSingle(),
      loadStats(accountId),
    ])
    const error = open.error ?? history.error ?? report.error
    if (error) throw new Error(error.message)
    return NextResponse.json({
      open: open.data,
      history: history.data,
      lastReport: report.data,
      stats,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/follow-ups — schedule one by hand. Agent+. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`follow-up:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseNewFollowUp(await request.json().catch(() => null))
    if (!parsed.ok) return NextResponse.json({ error: t(parsed.error) }, { status: 400 })
    const { contactId, kind, topic, message, dueAt } = parsed.value

    const { data: conversation, error: lookupError } = await supabase
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .maybeSingle()
    if (lookupError) throw new Error(lookupError.message)
    if (!conversation) return NextResponse.json({ error: t('noConversation') }, { status: 400 })

    const { data: id, error } = await supabaseAdmin().rpc('create_follow_up', {
      p_account: accountId,
      p_contact: contactId,
      p_conversation: conversation.id,
      p_source: 'manual',
      p_kind: kind,
      p_topic: topic,
      p_quote: null,
      p_message: message,
      p_due: dueAt.toISOString(),
      p_status: 'scheduled',
      p_user: userId,
    })
    if (error) throw new Error(error.message)
    if (!id) return NextResponse.json({ error: t('notAllowed') }, { status: 409 })
    return NextResponse.json({ id }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
