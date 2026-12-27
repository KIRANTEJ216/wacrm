import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { saveLeads } from '@/lib/leads/intake'
import { leadPhone } from '@/lib/leads/parse'
import { processLeads } from '@/lib/leads/process'
import { isLeadKind, type LeadSource } from '@/lib/leads/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 60

const t = getT('LeadSources.errors')

/**
 * POST /api/leads/sources/[kind]/test — admin+. Body: { phone }
 * Runs a made-up lead through the real steps, so the greeting is a real
 * WhatsApp message to that number.
 */
export async function POST(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:leads:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { kind } = await params
    const body = (await request.json().catch(() => null)) as { phone?: unknown } | null
    const phone = leadPhone(body?.phone)
    if (!phone) return NextResponse.json({ error: t('phoneInvalid') }, { status: 400 })

    const db = supabaseAdmin()
    const { data: source, error } = isLeadKind(kind)
      ? await db.from('lead_sources').select('id, account_id, kind').eq('account_id', accountId).eq('kind', kind).maybeSingle()
      : { data: null, error: null }
    if (error) throw new Error(error.message)
    if (!source) return NextResponse.json({ error: t('linkFirst') }, { status: 409 })

    const ids = await saveLeads(
      source as Pick<LeadSource, 'id' | 'account_id' | 'kind'>,
      [
        {
          externalId: `test-${randomUUID()}`,
          leadType: null,
          name: getT('LeadSources')('test.leadName'),
          phone,
          email: null,
          company: null,
          city: null,
          product: getT('LeadSources')('test.product'),
          message: null,
          doNotDisturb: false,
          enquiredAt: new Date(),
          payload: {},
        },
      ],
      { isTest: true },
    )
    await processLeads(ids)
    const { data: lead, error: readError } = await db
      .from('leads')
      .select('status, reason, reply_status, reply_reason, error, conversation_id')
      .eq('id', ids[0])
      .single()
    if (readError) throw new Error(readError.message)
    return NextResponse.json({ lead })
  } catch (err) {
    return toErrorResponse(err)
  }
}
