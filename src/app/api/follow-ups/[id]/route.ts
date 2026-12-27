import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { parseDueAt, parseMessage } from '@/lib/follow-ups/validate'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('FollowUps.errors')

/** `sending` is missing on purpose: that message may already be on its way. */
const OPEN = ['suggested', 'scheduled', 'failed']

/**
 * PATCH /api/follow-ups/[id] — agent+.
 * Body: { action: 'schedule', message_text, due_at } | { action: 'done' } | { action: 'cancel' }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`follow-up:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const now = new Date()
    let patch: Record<string, unknown>
    if (body?.action === 'schedule') {
      const message = parseMessage(body.message_text)
      if (!message) return NextResponse.json({ error: t('messageInvalid') }, { status: 400 })
      const dueAt = parseDueAt(body.due_at, now)
      if (!dueAt) return NextResponse.json({ error: t('dateInvalid') }, { status: 400 })
      patch = {
        status: 'scheduled',
        reason: null,
        error: null,
        message_text: message,
        due_at: dueAt.toISOString(),
        approved_by: userId,
        reminded_at: null,
      }
    } else if (body?.action === 'done') {
      patch = { status: 'done', reason: null }
    } else if (body?.action === 'cancel') {
      patch = { status: 'cancelled', reason: 'manual' }
    } else {
      return NextResponse.json({ error: t('actionInvalid') }, { status: 400 })
    }

    const db = supabaseAdmin()
    const { data, error } = await db
      .from('follow_ups')
      .update({ ...patch, updated_at: now.toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', OPEN)
      .select('id')
      .maybeSingle()
    // One open follow-up per lead: a failed one can't be revived beside a newer one.
    if (error?.code === '23505') return NextResponse.json({ error: t('anotherOpen') }, { status: 409 })
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ error: t('changed') }, { status: 409 })
    return NextResponse.json({ id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
