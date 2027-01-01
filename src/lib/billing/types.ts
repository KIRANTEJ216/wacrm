export type DocumentKind = 'quotation' | 'invoice'
export type TaxMode = 'none' | 'cgst_sgst' | 'igst'
export type DocumentStatus = 'open' | 'accepted' | 'paid' | 'cancelled'
export type PaymentMethod = 'razorpay' | 'upi'
export type PaymentStatus = 'pending' | 'paid' | 'cancelled' | 'expired'

export const TAX_MODES: TaxMode[] = ['none', 'cgst_sgst', 'igst']

export interface LineItem {
  description: string
  /** HSN code for goods, SAC code for services. */
  hsn: string
  quantity: number
  unit_price: number
  /** GST percent on this line. */
  tax_rate: number
}

export interface Party {
  name: string
  address: string
  phone: string
  email: string
  gstin: string
}

export interface BillingDocument {
  id: string
  account_id: string
  kind: DocumentKind
  number: string
  contact_id: string | null
  deal_id: string | null
  source_document_id: string | null
  seller: Party
  customer: Party
  issue_date: string
  due_date: string | null
  currency: string
  tax_mode: TaxMode
  items: LineItem[]
  subtotal: number
  tax_total: number
  total: number
  notes: string | null
  status: DocumentStatus
  sent_at: string | null
  created_at: string
}

export interface BillingSettings {
  business_name: string | null
  address: string | null
  phone: string | null
  email: string | null
  gstin: string | null
  quotation_prefix: string
  invoice_prefix: string
  terms: string | null
  document_template_name: string | null
  document_template_language: string | null
  upi_id: string | null
  reminders_enabled: boolean
  reminder_days: number[]
  reminder_time: string
  timezone: string
  payment_template_name: string | null
  payment_template_language: string | null
}

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  business_name: null,
  address: null,
  phone: null,
  email: null,
  gstin: null,
  quotation_prefix: 'QT',
  invoice_prefix: 'INV',
  terms: null,
  document_template_name: null,
  document_template_language: null,
  upi_id: null,
  reminders_enabled: false,
  reminder_days: [1, 3, 7],
  reminder_time: '10:00',
  timezone: 'Asia/Kolkata',
  payment_template_name: null,
  payment_template_language: null,
}

/** What the settings screen may know about the Razorpay account. Never the secrets. */
export interface GatewayView {
  key_id: string
  has_webhook_secret: boolean
  webhook_url: string | null
}

export interface PaymentRequest {
  id: string
  account_id: string
  contact_id: string | null
  conversation_id: string | null
  document_id: string | null
  amount: number
  currency: string
  description: string
  method: PaymentMethod
  status: PaymentStatus
  token: string
  upi_id: string | null
  payee_name: string | null
  gateway_link_id: string | null
  link_url: string | null
  sent_at: string | null
  paid_at: string | null
  paid_by: string | null
  payment_ref: string | null
  reminder_count: number
  next_reminder_at: string | null
  last_error: string | null
  created_by: string | null
  created_at: string
}

export const BILLING_LIMITS = {
  items: 50,
  description: 300,
  hsn: 12,
  name: 120,
  address: 300,
  contactLine: 120,
  notes: 1000,
  purpose: 120,
  prefix: 5,
  amount: 99_999_999,
  reminders: 5,
  reminderDay: 90,
} as const

/** Name, document number, total. */
export const DOCUMENT_TEMPLATE = { max: 3, header: 'document' } as const
/** Name, amount, what it is for, payment link. Without the link nobody can pay. */
export const PAYMENT_TEMPLATE = { max: 4, min: 4 } as const
