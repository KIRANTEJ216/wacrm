import { createHmac, timingSafeEqual } from 'node:crypto'

// Razorpay Payment Links: https://razorpay.com/docs/api/payments/payment-links/

const API = 'https://api.razorpay.com/v1'
const TIMEOUT_MS = 10_000

export interface RazorpayKeys {
  keyId: string
  keySecret: string
}

export interface PaymentLink {
  id: string
  short_url: string
  status: 'created' | 'partially_paid' | 'expired' | 'cancelled' | 'paid'
  reference_id?: string
  /** In paise. */
  amount: number
  payments?: { payment_id: string; created_at?: number }[] | null
}

export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function call<T>(keys: RazorpayKeys, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const json = (await res.json().catch(() => null)) as (T & { error?: { description?: string } }) | null
  if (!res.ok || !json) throw new RazorpayError(json?.error?.description ?? `Razorpay ${res.status}`, res.status)
  return json
}

/** Throws when Razorpay does not accept the keys. Changes nothing there. */
export const checkKeys = (keys: RazorpayKeys) => call<unknown>(keys, 'GET', '/payments?count=1')

/** Razorpay's own SMS, emails and reminders stay off: the CRM writes on WhatsApp. */
export const createLink = (
  keys: RazorpayKeys,
  link: { amount: number; description: string; reference: string; customerName: string },
) =>
  call<PaymentLink>(keys, 'POST', '/payment_links/', {
    amount: Math.round(link.amount * 100),
    currency: 'INR',
    accept_partial: false,
    reference_id: link.reference,
    description: link.description,
    customer: { name: link.customerName },
    notify: { sms: false, email: false },
    reminder_enable: false,
  })

export const fetchLink = (keys: RazorpayKeys, id: string) =>
  call<PaymentLink>(keys, 'GET', `/payment_links/${encodeURIComponent(id)}`)

export const cancelLink = (keys: RazorpayKeys, id: string) =>
  call<PaymentLink>(keys, 'POST', `/payment_links/${encodeURIComponent(id)}/cancel`)

/** `signature` is the X-Razorpay-Signature header: HMAC-SHA256 of the exact body. */
export function signatureMatches(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex'))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
