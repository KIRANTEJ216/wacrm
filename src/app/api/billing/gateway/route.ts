import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { loadKeys } from '@/lib/billing/payments'
import { checkKeys, RazorpayError } from '@/lib/billing/razorpay'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'

const KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/
const clean = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 200) : '')

/** PUT /api/billing/gateway — admin+. Body: { key_id, key_secret?, webhook_secret? }; an empty secret keeps the saved one. */
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const keyId = clean(body?.key_id)
    const keySecret = clean(body?.key_secret)
    const webhookSecret = clean(body?.webhook_secret)
    if (!KEY_ID.test(keyId)) throw new BillingError('keyInvalid')

    const db = supabaseAdmin()
    const saved = await loadKeys(db, accountId)
    // A saved secret belongs to the saved key only.
    const secret = keySecret || (saved?.keyId === keyId ? saved.keySecret : '')
    if (!secret) throw new BillingError('secretRequired')
    try {
      await checkKeys({ keyId, keySecret: secret })
    } catch (err) {
      const refused = err instanceof RazorpayError && err.status === 401
      throw new BillingError(refused ? 'keysRefused' : 'razorpayFailed', refused ? 400 : 502, refused ? '' : String(err))
    }

    const row = {
      key_id: keyId,
      key_secret: encrypt(secret),
      ...(webhookSecret && { webhook_secret: encrypt(webhookSecret) }),
      updated_at: new Date().toISOString(),
    }
    const { error } = saved
      ? await db.from('payment_gateways').update(row).eq('account_id', accountId)
      : await db
          .from('payment_gateways')
          .insert({ ...row, account_id: accountId, webhook_token: randomBytes(24).toString('base64url') })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return billingErrorResponse(err)
  }
}

/** DELETE /api/billing/gateway — admin+. Links already sent stay open at Razorpay. */
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const { error } = await supabaseAdmin().from('payment_gateways').delete().eq('account_id', accountId)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
