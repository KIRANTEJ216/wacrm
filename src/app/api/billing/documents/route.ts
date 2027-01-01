import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { createDocument } from '@/lib/billing/documents'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { hasUnprintableText } from '@/lib/billing/pdf'
import { parseDocument } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** POST /api/billing/documents — agent+. Saves a quotation or an invoice under the next number. */
export async function POST(request: Request) {
  try {
    const { account, userId } = await requireRole('agent')
    const limit = checkRateLimit(`billing:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseDocument(await request.json().catch(() => null))
    if (!parsed.ok) throw new BillingError(parsed.error)
    const doc = await createDocument(supabaseAdmin(), account, userId, parsed.value)
    return NextResponse.json({ id: doc.id, number: doc.number, unprintable: hasUnprintableText(doc) }, { status: 201 })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
