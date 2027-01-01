import type { LineItem, TaxMode } from './types'

// Money is added up in whole paise, so 0.1 + 0.2 stays 0.30.

const toPaise = (value: number) => Math.round((value + Number.EPSILON) * 100)
const fromPaise = (paise: number) => paise / 100

export interface TaxLine {
  /** For example "CGST" with half the line's rate. */
  label: 'CGST' | 'SGST' | 'IGST'
  rate: number
  amount: number
}

export interface Totals {
  subtotal: number
  taxes: TaxLine[]
  taxTotal: number
  total: number
}

export function lineAmount(item: Pick<LineItem, 'quantity' | 'unit_price'>): number {
  return fromPaise(toPaise(item.quantity * item.unit_price))
}

/** Prices are before tax. Tax is worked out per rate, as on a GST invoice. */
export function totalsOf(items: LineItem[], mode: TaxMode): Totals {
  let subtotal = 0
  const byRate = new Map<number, number>()
  for (const item of items) {
    const amount = toPaise(item.quantity * item.unit_price)
    subtotal += amount
    if (mode !== 'none' && item.tax_rate > 0) {
      byRate.set(item.tax_rate, (byRate.get(item.tax_rate) ?? 0) + amount)
    }
  }

  const taxes: TaxLine[] = []
  let taxTotal = 0
  const add = (label: TaxLine['label'], rate: number, base: number) => {
    const amount = Math.round((base * rate) / 100)
    taxes.push({ label, rate, amount: fromPaise(amount) })
    taxTotal += amount
  }
  for (const [rate, base] of [...byRate].sort(([a], [b]) => a - b)) {
    if (mode === 'igst') add('IGST', rate, base)
    else {
      add('CGST', rate / 2, base)
      add('SGST', rate / 2, base)
    }
  }
  return {
    subtotal: fromPaise(subtotal),
    taxes,
    taxTotal: fromPaise(taxTotal),
    total: fromPaise(subtotal + taxTotal),
  }
}

/** With paise, unlike formatCurrency, which rounds to whole rupees. */
export function formatMoney(value: number, currency: string): string {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US'
  const amount = Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return currency === 'INR' ? `₹${amount}` : `${currency} ${amount}`
}
