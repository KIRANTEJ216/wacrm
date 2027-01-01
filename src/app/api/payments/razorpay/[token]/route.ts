import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/api/v1/pagination'
import { loadPayment, markPaid } from '@/lib/billing/payments'
import { signatureMatches, type PaymentLink } from '@/lib/billing/razorpay'
import { decrypt } from '@/lib/whatsapp/encryption'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

// Razorpay calls this when a payment link is paid. The token says whose
// account it is; the signature proves that Razorpay sent it.

const MAX_BODY_BYTES = 256 * 1024
const answer = (status: number) => new Response(null, { status })

interface LinkEvent {
  event?: string
  payload?: {
    payment_link?: { entity?: PaymentLink }
    payment?: { entity?: { id?: string; created_at?: number } }
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[\w-]{20,100}$/.test(token)) return answer(404)
  const db = supabaseAdmin()
  const { data: gateway, error } = await db
    .from('payment_gateways')
    .select('account_id, webhook_secret')
    .eq('webhook_token', token)
    .maybeSingle()
  if (error) {
    console.error('[payments] gateway lookup failed:', error)
    return answer(500)
  }
  if (!gateway) return answer(404)

  const raw = await readCappedBody(request, MAX_BODY_BYTES)
  if (raw === null) return answer(413)
  const signature = request.headers.get('x-razorpay-signature')
  if (!gateway.webhook_secret || !signatureMatches(raw, signature, decrypt(gateway.webhook_secret))) return answer(401)

  try {
    const body = JSON.parse(raw) as LinkEvent
    const link = body.payload?.payment_link?.entity
    // Other events, and links made outside the CRM, need nothing from us.
    if (body.event !== 'payment_link.paid' || link?.status !== 'paid' || !isUuid(link.reference_id ?? '')) return answer(200)
    const payment = await loadPayment(db, gateway.account_id, link.reference_id!)
    if (!payment || (payment.gateway_link_id && payment.gateway_link_id !== link.id)) return answer(200)
    const paid = body.payload?.payment?.entity
    await markPaid(db, payment, {
      userId: null,
      ref: paid?.id,
      paidAt: paid?.created_at ? new Date(paid.created_at * 1000) : null,
    })
    return answer(200)
  } catch (err) {
    console.error('[payments] webhook failed:', err)
    // Razorpay sends it again.
    return answer(500)
  }
}
