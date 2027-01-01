import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadBillingSettings } from '@/lib/billing/documents'
import { BillingError, billingErrorResponse } from '@/lib/billing/error'
import { DOCUMENT_TEMPLATE, PAYMENT_TEMPLATE, type GatewayView } from '@/lib/billing/types'
import { parseBillingSettings } from '@/lib/billing/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getBaseUrl } from '@/lib/site-url'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { utilityTemplateFits } from '@/lib/whatsapp/utility-template'

/** GET /api/billing/settings — any member. Secrets never leave the server. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, role, account } = await getCurrentAccount()
    const settings = await loadBillingSettings(supabase, accountId)
    const { data, error } = await supabaseAdmin()
      .from('payment_gateways')
      .select('key_id, webhook_secret, webhook_token')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const baseUrl = getBaseUrl(request)
    const gateway: GatewayView | null = data && {
      key_id: data.key_id,
      has_webhook_secret: Boolean(data.webhook_secret),
      webhook_url:
        baseUrl && hasMinRole(role, 'admin') ? `${baseUrl}/api/payments/razorpay/${data.webhook_token}` : null,
    }
    return NextResponse.json({ settings, gateway, account_name: account.name })
  } catch (err) {
    return billingErrorResponse(err)
  }
}

/** PUT /api/billing/settings — admin+. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:billing:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseBillingSettings(await request.json().catch(() => null))
    if (!parsed.ok) throw new BillingError(parsed.error)
    const settings = parsed.value

    const checks = [
      [settings.document_template_name, settings.document_template_language, DOCUMENT_TEMPLATE, 'documentTemplate'],
      [settings.payment_template_name, settings.payment_template_language, PAYMENT_TEMPLATE, 'paymentTemplate'],
    ] as const
    for (const [name, language, needs, error] of checks) {
      if (!name) continue
      const { row } = await resolveTemplateRow(supabase, accountId, name, language)
      if (!row || !utilityTemplateFits(row, needs)) throw new BillingError(error)
    }

    const { error } = await supabaseAdmin()
      .from('billing_settings')
      .upsert({ account_id: accountId, ...settings, updated_at: new Date().toISOString() })
    if (error) throw new Error(error.message)
    return NextResponse.json({ settings })
  } catch (err) {
    return billingErrorResponse(err)
  }
}
