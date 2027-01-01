import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { cancelDocumentPayments } from '@/lib/billing/payments'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** PATCH /api/billing/documents/[id] — agent+. Body: { action: 'paid' | 'cancel' } */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`billing:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const { action } = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown }
    if (action !== 'paid' && action !== 'cancel') throw new BillingError('invalid')

    const db = supabaseAdmin()
    // Before the invoice itself: a payment that just came in must win.
    await cancelDocumentPayments(db, accountId, id)
    let query = db
      .from('billing_documents')
      .update({ status: action === 'paid' ? 'paid' : 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
    query = action === 'paid' ? query.eq('kind', 'invoice').eq('status', 'open') : query.in('status', ['open', 'accepted'])
    const { data, error } = await query.select('id').maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new BillingError('changed', 409)
    return NextResponse.json({ id })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
