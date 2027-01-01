import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { sendCustomerMessage } from '@/lib/whatsapp/customer-message'
import { decrypt } from '@/lib/whatsapp/encryption'
import { formatMoney } from './calc'
import { conversationOf, loadBillingSettings, loadDocument } from './documents'
import { BillingError } from './error'
import { cancelLink, createLink, fetchLink, type PaymentLink, type RazorpayKeys } from './razorpay'
import type { PaymentRequest } from './types'
import type { NewPayment } from './validate'

// Payment requests. Only Razorpay or a person in the CRM can mark one paid:
// what a customer writes or a screenshot they send never does.
// `db` is the service role client throughout.

const t = getT('Billing.messages')

const CHECK_EVERY_MS = 10 * 60_000
const CHECKS_PER_RUN = 20
const RETRY_MS = 30 * 60_000

const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500)

export async function loadKeys(db: SupabaseClient, accountId: string): Promise<RazorpayKeys | null> {
  const { data, error } = await db
    .from('payment_gateways')
    .select('key_id, key_secret')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data && { keyId: data.key_id, keySecret: decrypt(data.key_secret) }
}

async function update(db: SupabaseClient, id: string, patch: Partial<PaymentRequest> & Record<string, unknown>) {
  const { error } = await db
    .from('payment_requests')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function loadPayment(db: SupabaseClient, accountId: string, id: string): Promise<PaymentRequest | null> {
  const { data, error } = await db
    .from('payment_requests')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as PaymentRequest | null
}

/** Returns false when it was already settled. `userId` null means Razorpay confirmed it. */
export async function markPaid(
  db: SupabaseClient,
  request: Pick<PaymentRequest, 'id' | 'account_id'>,
  by: { userId: string | null; ref?: string | null; paidAt?: Date | null },
): Promise<boolean> {
  const { data, error } = await db.rpc('mark_payment_paid', {
    p_account: request.account_id,
    p_request: request.id,
    p_user: by.userId,
    p_ref: by.ref ?? null,
    p_paid_at: by.paidAt?.toISOString() ?? null,
  })
  if (error) throw new Error(error.message)
  return data === true
}

/** An invoice can be asked for in parts, but never for more than its total. */
async function checkDocument(db: SupabaseClient, accountId: string, payment: NewPayment): Promise<void> {
  if (!payment.document_id) return
  const doc = await loadDocument(db, accountId, payment.document_id)
  if (doc?.kind !== 'invoice' || doc.status !== 'open' || doc.contact_id !== payment.contact_id) {
    throw new BillingError('changed', 409)
  }
  if (doc.currency !== 'INR') throw new BillingError('rupeesOnly')
  const { data, error } = await db
    .from('payment_requests')
    .select('amount')
    .eq('document_id', doc.id)
    .in('status', ['pending', 'paid'])
  if (error) throw new Error(error.message)
  const asked = (data ?? []).reduce((sum, r) => sum + Number(r.amount), payment.amount)
  if (Math.round(asked * 100) > Math.round(Number(doc.total) * 100)) throw new BillingError('overInvoice', 409)
}

/** `sent` is false when WhatsApp needs a template nobody has chosen; the link still works. */
export async function createPayment(
  db: SupabaseClient,
  account: { id: string; name: string },
  userId: string,
  payment: NewPayment,
  baseUrl: string,
): Promise<{ id: string; link: string; sent: boolean }> {
  const { data: contact, error: contactError } = await db
    .from('contacts')
    .select('name')
    .eq('id', payment.contact_id)
    .eq('account_id', account.id)
    .maybeSingle()
  if (contactError) throw new Error(contactError.message)
  if (!contact) throw new BillingError('contactRequired')
  await checkDocument(db, account.id, payment)

  const settings = await loadBillingSettings(db, account.id)
  const keys = payment.method === 'razorpay' ? await loadKeys(db, account.id) : null
  if (payment.method === 'razorpay' && !keys) throw new BillingError('razorpayMissing')
  if (payment.method === 'upi' && !settings.upi_id) throw new BillingError('upiMissing')

  const token = randomBytes(24).toString('base64url')
  const { data, error } = await db
    .from('payment_requests')
    .insert({
      account_id: account.id,
      contact_id: payment.contact_id,
      conversation_id: await conversationOf(db, account.id, payment.contact_id),
      document_id: payment.document_id,
      amount: payment.amount,
      description: payment.description,
      method: payment.method,
      token,
      link_url: payment.method === 'upi' ? `${baseUrl}/pay/${token}` : null,
      upi_id: payment.method === 'upi' ? settings.upi_id : null,
      payee_name: settings.business_name || account.name,
      created_by: userId,
    })
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  let request = data as PaymentRequest

  if (keys) {
    try {
      const link = await createLink(keys, {
        amount: payment.amount,
        description: payment.description,
        reference: request.id,
        customerName: contact.name || t('customer'),
      })
      const made = { gateway_link_id: link.id, link_url: link.short_url }
      await update(db, request.id, made)
      request = { ...request, ...made }
    } catch (err) {
      await update(db, request.id, { status: 'cancelled', last_error: reasonOf(err) })
      throw new BillingError('razorpayFailed', 502, reasonOf(err))
    }
  }

  try {
    return { id: request.id, link: request.link_url!, sent: await sendPayment(db, request, 'payment') }
  } catch (err) {
    // The request and its link exist, so the person can send it again or copy the link.
    await update(db, request.id, { last_error: reasonOf(err) })
    return { id: request.id, link: request.link_url!, sent: false }
  }
}

/** Sends the request or a reminder. False when the chat is closed and no template fits. */
export async function sendPayment(
  db: SupabaseClient,
  request: PaymentRequest,
  kind: 'payment' | 'reminder',
): Promise<boolean> {
  const { account_id, contact_id, conversation_id, link_url } = request
  if (!contact_id || !conversation_id || !link_url) throw new BillingError('contactGone', 409)
  const settings = await loadBillingSettings(db, account_id)
  const { data: contact } = await db.from('contacts').select('name').eq('id', contact_id).maybeSingle()
  const name = contact?.name || t('customer')
  const amount = formatMoney(Number(request.amount), request.currency)
  const result = await sendCustomerMessage({
    accountId: account_id,
    contactId: contact_id,
    conversationId: conversation_id,
    text: t(kind, { name, amount, purpose: request.description }),
    button: { label: t('payButton'), url: link_url },
    template: {
      name: settings.payment_template_name,
      language: settings.payment_template_language,
      values: [name, amount, request.description, link_url],
    },
  })
  if (result === 'no_template') {
    await update(db, request.id, { last_error: getT('Billing.errors')('paymentWindowClosed') })
    return false
  }
  if (request.sent_at) {
    await update(db, request.id, { last_error: null })
    return true
  }
  const sentAt = new Date().toISOString()
  // Booked even while reminders are off, so switching them on later works.
  const { data: next, error } = await db.rpc('next_payment_reminder', {
    p_account: account_id,
    p_sent_at: sentAt,
    p_count: 0,
  })
  if (error) throw new Error(error.message)
  await update(db, request.id, { sent_at: sentAt, next_reminder_at: next, last_error: null })
  return true
}

/** Copies what Razorpay says about a link. Returns the status the request has now. */
async function applyLink(db: SupabaseClient, request: PaymentRequest, link: PaymentLink) {
  if (link.status === 'paid') {
    const payment = link.payments?.[0]
    await markPaid(db, request, {
      userId: null,
      ref: payment?.payment_id,
      paidAt: payment?.created_at ? new Date(payment.created_at * 1000) : null,
    })
    return 'paid'
  }
  if (request.status === 'pending' && (link.status === 'cancelled' || link.status === 'expired')) {
    const { error } = await db
      .from('payment_requests')
      .update({ status: link.status, next_reminder_at: null, updated_at: new Date().toISOString() })
      .eq('id', request.id)
      .eq('status', 'pending')
    if (error) throw new Error(error.message)
    return link.status
  }
  return request.status
}

/** Asks Razorpay. A UPI request has nobody to ask, so its status stays as it is. */
export async function checkPayment(db: SupabaseClient, request: PaymentRequest) {
  if (request.method !== 'razorpay' || !request.gateway_link_id) return request.status
  const keys = await loadKeys(db, request.account_id)
  if (!keys) throw new BillingError('razorpayMissing')
  return applyLink(db, request, await fetchLink(keys, request.gateway_link_id))
}

/** Closes the link at Razorpay, so nobody can pay it any more. 'paid' when someone just did. */
export async function closeLink(db: SupabaseClient, request: PaymentRequest): Promise<'closed' | 'paid'> {
  if (request.method !== 'razorpay' || !request.gateway_link_id) return 'closed'
  const keys = await loadKeys(db, request.account_id)
  if (!keys) throw new BillingError('razorpayMissing')
  try {
    await cancelLink(keys, request.gateway_link_id)
  } catch (err) {
    // Razorpay refuses when the link was just paid, or is closed already.
    const status = await checkPayment(db, request).catch(() => 'pending')
    if (status === 'paid') return 'paid'
    if (status === 'pending') throw new BillingError('razorpayFailed', 502, reasonOf(err))
  }
  return 'closed'
}

export async function cancelPayment(db: SupabaseClient, request: PaymentRequest): Promise<'cancelled' | 'paid'> {
  if ((await closeLink(db, request)) === 'paid') return 'paid'
  await update(db, request.id, { status: 'cancelled', next_reminder_at: null })
  return 'cancelled'
}

/** Closes every open request of an invoice that is cancelled or paid another way. */
export async function cancelDocumentPayments(db: SupabaseClient, accountId: string, documentId: string): Promise<void> {
  const { data, error } = await db
    .from('payment_requests')
    .select('*')
    .eq('account_id', accountId)
    .eq('document_id', documentId)
    .eq('status', 'pending')
  if (error) throw new Error(error.message)
  for (const request of (data ?? []) as PaymentRequest[]) {
    if ((await cancelPayment(db, request)) === 'paid') throw new BillingError('justPaid', 409)
  }
}

/** Cron: reminds customers whose request is still unpaid. */
export async function sendPaymentReminders(): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('claim_payment_reminders')
  if (error) throw new Error(error.message)
  let sent = 0
  for (const request of (data ?? []) as PaymentRequest[]) {
    try {
      // Never ask someone who has just paid. If Razorpay doesn't answer, wait.
      if ((await checkPayment(db, request)) !== 'pending') continue
    } catch (err) {
      await update(db, request.id, {
        reminder_count: request.reminder_count - 1,
        next_reminder_at: new Date(Date.now() + RETRY_MS).toISOString(),
        last_error: reasonOf(err),
      })
      continue
    }
    try {
      if (await sendPayment(db, request, 'reminder')) sent++
    } catch (err) {
      await update(db, request.id, { last_error: reasonOf(err) })
    }
  }
  return sent
}

/** Cron: finds payments whose webhook never arrived or was never set up. */
export async function checkPendingPayments(): Promise<number> {
  const db = supabaseAdmin()
  const before = new Date(Date.now() - CHECK_EVERY_MS).toISOString()
  const { data, error } = await db
    .from('payment_requests')
    .select('*')
    .eq('status', 'pending')
    .eq('method', 'razorpay')
    .not('gateway_link_id', 'is', null)
    .or(`last_checked_at.is.null,last_checked_at.lt.${before}`)
    .order('last_checked_at', { ascending: true, nullsFirst: true })
    .limit(CHECKS_PER_RUN)
  if (error) throw new Error(error.message)
  const results = await Promise.all(
    ((data ?? []) as PaymentRequest[]).map(async (request) => {
      // Written first, so one broken account can't hold up the others.
      await update(db, request.id, { last_checked_at: new Date().toISOString() })
      try {
        return await checkPayment(db, request)
      } catch (err) {
        console.error('[payments] check failed:', request.id, reasonOf(err))
        return 'pending'
      }
    }),
  )
  return results.filter((status) => status === 'paid').length
}
