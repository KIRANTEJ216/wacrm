import { isUuid } from '@/lib/api/v1/pagination'
import { isValidTimeZone } from '@/lib/automations/time-of-day'
import { CURRENCIES } from '@/lib/currency'
import { totalsOf, type Totals } from './calc'
import {
  BILLING_LIMITS as MAX,
  TAX_MODES,
  type BillingSettings,
  type DocumentKind,
  type LineItem,
  type Party,
  type PaymentMethod,
  type TaxMode,
} from './types'

/** Error codes are keys under `Billing.errors` in the message files. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

class Invalid extends Error {}

type Body = Record<string, unknown>

function check<T>(body: unknown, read: (b: Body) => T): Checked<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid' }
  try {
    return { ok: true, value: read(body as Body) }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}

const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

function text(value: unknown, max: number, error = 'tooLong'): string {
  const result = clean(value)
  if (result.length > max) throw new Invalid(error)
  return result
}

const uuid = (value: unknown) => (typeof value === 'string' && isUuid(value) ? value : null)

const DATE = /^\d{4}-\d{2}-\d{2}$/
function date(value: unknown): string | null {
  const raw = clean(value)
  if (!raw) return null
  const at = DATE.test(raw) ? new Date(`${raw}T00:00:00Z`) : null
  // The second test refuses 2027-02-31.
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== raw) throw new Invalid('dateInvalid')
  return raw
}

function number(value: unknown, min: number, max: number, error: string): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new Invalid(error)
  return n
}

/** State code, PAN, then three more characters. */
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
function gstin(value: unknown): string {
  const raw = clean(value).toUpperCase()
  if (raw && !GSTIN.test(raw)) throw new Invalid('gstinInvalid')
  return raw
}

function party(value: unknown): Party {
  const p = (value && typeof value === 'object' ? value : {}) as Body
  return {
    name: text(p.name, MAX.name),
    address: text(p.address, MAX.address),
    phone: text(p.phone, MAX.contactLine),
    email: text(p.email, MAX.contactLine),
    gstin: gstin(p.gstin),
  }
}

function lineItem(value: unknown): LineItem {
  const i = (value && typeof value === 'object' ? value : {}) as Body
  const description = text(i.description, MAX.description)
  if (!description) throw new Invalid('itemDescription')
  return {
    description,
    hsn: text(i.hsn, MAX.hsn),
    quantity: number(i.quantity, 0.001, MAX.amount, 'itemQuantity'),
    unit_price: number(i.unit_price, 0, MAX.amount, 'itemPrice'),
    tax_rate: number(i.tax_rate ?? 0, 0, 100, 'itemTax'),
  }
}

export interface NewDocument extends Pick<Totals, 'subtotal' | 'total'> {
  kind: DocumentKind
  contact_id: string
  deal_id: string | null
  /** The quotation an invoice is made from. */
  source_document_id: string | null
  customer: Party
  issue_date: string
  due_date: string | null
  currency: string
  tax_mode: TaxMode
  items: LineItem[]
  tax_total: number
  notes: string | null
}

export function parseDocument(body: unknown): Checked<NewDocument> {
  return check(body, (b) => {
    if (b.kind !== 'quotation' && b.kind !== 'invoice') throw new Invalid('invalid')
    if (typeof b.contact_id !== 'string' || !isUuid(b.contact_id)) throw new Invalid('contactRequired')
    const customer = party(b.customer)
    if (!customer.name) throw new Invalid('customerName')
    const currency = CURRENCIES.find((c) => c.code === b.currency)?.code
    const tax_mode = TAX_MODES.find((m) => m === b.tax_mode)
    const issue_date = date(b.issue_date)
    if (!currency || !tax_mode || !issue_date) throw new Invalid('invalid')
    const due_date = date(b.due_date)
    if (due_date && due_date < issue_date) throw new Invalid('dueBeforeIssue')
    const raw = Array.isArray(b.items) ? b.items : []
    if (raw.length === 0 || raw.length > MAX.items) throw new Invalid('itemCount')
    const items = raw.map(lineItem).map((i) => (tax_mode === 'none' ? { ...i, tax_rate: 0 } : i))
    const totals = totalsOf(items, tax_mode)
    if (totals.total <= 0 || totals.total > MAX.amount) throw new Invalid('totalInvalid')
    return {
      kind: b.kind,
      contact_id: b.contact_id,
      deal_id: uuid(b.deal_id),
      source_document_id: b.kind === 'invoice' ? uuid(b.source_document_id) : null,
      customer,
      issue_date,
      due_date,
      currency,
      tax_mode,
      items,
      subtotal: totals.subtotal,
      tax_total: totals.taxTotal,
      total: totals.total,
      notes: text(b.notes, MAX.notes) || null,
    }
  })
}

const UPI_ID = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/
const PREFIX = /^[A-Z0-9-]{1,5}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function parseBillingSettings(body: unknown): Checked<BillingSettings> {
  return check(body, (b) => {
    const prefix = (value: unknown) => {
      const raw = clean(value).toUpperCase()
      if (!PREFIX.test(raw)) throw new Invalid('prefixInvalid')
      return raw
    }
    const upi = clean(b.upi_id)
    if (upi && !UPI_ID.test(upi)) throw new Invalid('upiInvalid')
    const days = [...new Set(Array.isArray(b.reminder_days) ? b.reminder_days : [])].map((d) =>
      number(d, 1, MAX.reminderDay, 'reminderDays'),
    )
    if (days.length > MAX.reminders || days.some((d) => !Number.isInteger(d))) throw new Invalid('reminderDays')
    const time = clean(b.reminder_time)
    if (!TIME.test(time) || !isValidTimeZone(b.timezone)) throw new Invalid('timeInvalid')
    return {
      business_name: text(b.business_name, MAX.name) || null,
      address: text(b.address, MAX.address) || null,
      phone: text(b.phone, MAX.contactLine) || null,
      email: text(b.email, MAX.contactLine) || null,
      gstin: gstin(b.gstin) || null,
      quotation_prefix: prefix(b.quotation_prefix),
      invoice_prefix: prefix(b.invoice_prefix),
      terms: text(b.terms, MAX.notes) || null,
      document_template_name: clean(b.document_template_name) || null,
      document_template_language: clean(b.document_template_language) || null,
      upi_id: upi || null,
      reminders_enabled: b.reminders_enabled === true,
      reminder_days: days.sort((x, y) => x - y),
      reminder_time: time,
      timezone: b.timezone,
      payment_template_name: clean(b.payment_template_name) || null,
      payment_template_language: clean(b.payment_template_language) || null,
    }
  })
}

export interface NewPayment {
  contact_id: string
  document_id: string | null
  amount: number
  description: string
  method: PaymentMethod
}

export function parsePayment(body: unknown): Checked<NewPayment> {
  return check(body, (b) => {
    if (typeof b.contact_id !== 'string' || !isUuid(b.contact_id)) throw new Invalid('contactRequired')
    const amount = number(b.amount, 1, MAX.amount, 'amountInvalid')
    // Razorpay takes whole paise only.
    if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw new Invalid('amountInvalid')
    const description = text(b.description, MAX.purpose).replace(/\s+/g, ' ')
    if (!description) throw new Invalid('purposeRequired')
    if (b.method !== 'razorpay' && b.method !== 'upi') throw new Invalid('invalid')
    return {
      contact_id: b.contact_id,
      document_id: uuid(b.document_id),
      amount: Math.round(amount * 100) / 100,
      description,
      method: b.method,
    }
  })
}
