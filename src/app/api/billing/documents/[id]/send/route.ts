import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendDocument } from '@/lib/billing/documents'
import { billingErrorResponse } from '@/lib/billing/error'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** POST /api/billing/documents/[id]/send — agent+. Sends the PDF on WhatsApp. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`billing:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)
    await sendDocument(supabaseAdmin(), accountId, (await params).id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
