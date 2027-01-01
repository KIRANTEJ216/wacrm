import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { cancelPayment, checkPayment, closeLink, loadPayment, markPaid, sendPayment } from '@/lib/billing/payments'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * PATCH /api/billing/payments/[id] — agent+.
 * Body: { action: 'paid' | 'cancel' | 'send' | 'check' }. Answers with the status afterwards.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`billing:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { action } = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown }
    const db = supabaseAdmin()
    const payment = await loadPayment(db, accountId, (await params).id)
    if (payment?.status !== 'pending') throw new BillingError('changed', 409)

    if (action === 'check' || action === 'send') {
      const status = await checkPayment(db, payment).catch((err) => {
        throw new BillingError('razorpayFailed', 502, String(err))
      })
      if (action === 'send' && status === 'pending') {
        const sent = await sendPayment(db, payment, payment.sent_at ? 'reminder' : 'payment').catch((err) => {
          throw new BillingError('sendFailed', 502, err instanceof Error ? err.message : '')
        })
        if (!sent) throw new BillingError('paymentWindowClosed', 409)
      }
      return NextResponse.json({ status })
    }
    if (action === 'cancel') return NextResponse.json({ status: await cancelPayment(db, payment) })
    if (action === 'paid') {
      // First, or the customer could pay a second time.
      if ((await closeLink(db, payment)) === 'closed') await markPaid(db, payment, { userId })
      return NextResponse.json({ status: 'paid' })
    }
    throw new BillingError('invalid')
  } catch (err) {
    return billingErrorResponse(err)
  }
}
