import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'

const t = getT('Billing.errors')

/** `code` is a key under `Billing.errors` in the message files. */
export class BillingError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    /** What Meta or Razorpay said. */
    readonly detail = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
  }
}

export function billingErrorResponse(err: unknown): NextResponse {
  if (!(err instanceof BillingError)) return toErrorResponse(err)
  return NextResponse.json({ error: [t(err.code), err.detail].filter(Boolean).join(' ') }, { status: err.status })
}
