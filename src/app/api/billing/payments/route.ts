import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { createPayment } from '@/lib/billing/payments'
import { parsePayment } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getBaseUrl } from '@/lib/site-url'

/** POST /api/billing/payments — agent+. Makes a payment request and sends it on WhatsApp. */
export async function POST(request: Request) {
  try {
    const { account, userId } = await requireRole('agent')
    const limit = checkRateLimit(`billing:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parsePayment(await request.json().catch(() => null))
    if (!parsed.ok) throw new BillingError(parsed.error)
    const baseUrl = getBaseUrl(request)
    if (!baseUrl) throw new BillingError('siteUrlMissing', 500)
    return NextResponse.json(await createPayment(supabaseAdmin(), account, userId, parsed.value, baseUrl), { status: 201 })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
