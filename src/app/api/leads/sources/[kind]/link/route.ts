import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { captureLink, newCaptureToken } from '@/lib/leads/link'
import { isLeadKind } from '@/lib/leads/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST /api/leads/sources/[kind]/link — admin+. Creates the private link, or
 * replaces it: the old one stops working at once. Settings are kept.
 */
export async function POST(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:leads:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { kind } = await params
    if (!isLeadKind(kind)) {
      return NextResponse.json({ error: getT('LeadSources.errors')('sourceUnknown') }, { status: 404 })
    }
    const token = newCaptureToken()
    const { error } = await supabaseAdmin()
      .from('lead_sources')
      .upsert(
        { account_id: accountId, kind, token, updated_at: new Date().toISOString() },
        { onConflict: 'account_id,kind' },
      )
    if (error) throw new Error(error.message)
    return NextResponse.json({ link: captureLink(request, kind, token) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
