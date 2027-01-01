import type { PaymentRequest } from './types'

/** Opens any UPI app with the amount filled in. Spaces must be %20: some apps show a plus sign as it is. */
export function upiLink(payment: Pick<PaymentRequest, 'upi_id' | 'payee_name' | 'amount' | 'description'>): string {
  const fields = {
    pa: payment.upi_id ?? '',
    pn: payment.payee_name ?? '',
    am: Number(payment.amount).toFixed(2),
    cu: 'INR',
    // UPI notes are short and allow few signs.
    tn: payment.description.replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50),
  }
  const query = Object.entries(fields).filter(([, v]) => v).map(
    // The ID is checked when it is saved, and some apps refuse %40 in it.
    ([k, v]) => `${k}=${k === 'pa' ? v : encodeURIComponent(v)}`,
  )
  return `upi://pay?${query.join('&')}`
}
