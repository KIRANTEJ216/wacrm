import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const t = getT('LeadSources.errors')

/** PATCH /api/leads/[id] — agent+. Marks a lead that needed a person as handled. */
export async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`lead:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const { data, error } = await supabaseAdmin()
      .from('leads')
      .update({ status: 'handled', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', ['needs_person', 'done'])
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ error: t('changed') }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
