import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { formatMoney, totalsOf } from './calc'
import { hasUnprintableText, pdfName, renderPdf } from './pdf'
import type { BillingDocument, LineItem } from './types'
import { parseBillingSettings, parseDocument, parsePayment } from './validate'
import { DEFAULT_BILLING_SETTINGS } from './types'

const item = (over: Partial<LineItem> = {}): LineItem => ({
  description: 'Site survey',
  hsn: '998341',
  quantity: 1,
  unit_price: 1000,
  tax_rate: 18,
  ...over,
})
const CONTACT = '11111111-1111-4111-8111-111111111111'
const input = (over: Record<string, unknown> = {}) => ({
  kind: 'quotation',
  contact_id: CONTACT,
  customer: { name: 'Asha' },
  issue_date: '2027-01-01',
  due_date: '',
  currency: 'INR',
  tax_mode: 'cgst_sgst',
  items: [item()],
  ...over,
})

describe('totalsOf', () => {
  it('splits GST in half inside a state and keeps it whole across states', () => {
    expect(totalsOf([item()], 'cgst_sgst')).toEqual({
      subtotal: 1000,
      taxes: [
        { label: 'CGST', rate: 9, amount: 90 },
        { label: 'SGST', rate: 9, amount: 90 },
      ],
      taxTotal: 180,
      total: 1180,
    })
    expect(totalsOf([item()], 'igst').taxes).toEqual([{ label: 'IGST', rate: 18, amount: 180 }])
  })

  it('groups lines by rate, skips 0% and adds no tax when tax is off', () => {
    const items = [item(), item({ unit_price: 500 }), item({ tax_rate: 5 }), item({ tax_rate: 0 })]
    expect(totalsOf(items, 'igst').taxes).toEqual([
      { label: 'IGST', rate: 5, amount: 50 },
      { label: 'IGST', rate: 18, amount: 270 },
    ])
    expect(totalsOf(items, 'none').total).toBe(3500)
  })

  it('does not lose paise', () => {
    const items = [item({ unit_price: 0.1 }), item({ unit_price: 0.2 }), item({ unit_price: 1.005 })]
    expect(totalsOf(items, 'none').total).toBe(1.31)
  })
})

it('writes rupees the Indian way', () => {
  expect(formatMoney(123456.5, 'INR')).toBe('₹1,23,456.50')
  expect(formatMoney(1234.5, 'USD')).toBe('USD 1,234.50')
})

describe('parseDocument', () => {
  it('works out the totals itself', () => {
    const parsed = parseDocument(input({ total: 1, subtotal: 1 }))
    expect(parsed).toMatchObject({ ok: true, value: { subtotal: 1000, tax_total: 180, total: 1180 } })
  })

  it.each([
    ['contactRequired', { contact_id: 'x' }],
    ['customerName', { customer: {} }],
    ['gstinInvalid', { customer: { name: 'A', gstin: '123' } }],
    ['dateInvalid', { due_date: '2027-02-31' }],
    ['dueBeforeIssue', { due_date: '2026-12-31' }],
    ['itemCount', { items: [] }],
    ['itemDescription', { items: [item({ description: ' ' })] }],
    ['itemQuantity', { items: [item({ quantity: 0 })] }],
    ['itemPrice', { items: [item({ unit_price: -5 })] }],
    ['itemTax', { items: [item({ tax_rate: 101 })] }],
    ['totalInvalid', { items: [item({ unit_price: 0 })] }],
    ['invalid', { currency: 'XXX' }],
  ])('refuses %s', (error, over) => {
    expect(parseDocument(input(over))).toEqual({ ok: false, error })
  })
})

describe('parsePayment', () => {
  const payment = { contact_id: CONTACT, amount: 250.5, description: 'Advance', method: 'upi' }
  it('accepts paise but nothing smaller', () => {
    expect(parsePayment(payment)).toMatchObject({ ok: true, value: { amount: 250.5 } })
    expect(parsePayment({ ...payment, amount: 1.001 })).toEqual({ ok: false, error: 'amountInvalid' })
    expect(parsePayment({ ...payment, amount: 0 })).toEqual({ ok: false, error: 'amountInvalid' })
    expect(parsePayment({ ...payment, description: '' })).toEqual({ ok: false, error: 'purposeRequired' })
  })
})

describe('parseBillingSettings', () => {
  it('tidies prefixes, GSTIN and reminder days', () => {
    const parsed = parseBillingSettings({
      ...DEFAULT_BILLING_SETTINGS,
      invoice_prefix: 'fla',
      gstin: '27aapfu0939f1zv',
      reminder_days: [7, 1, 7],
      upi_id: 'shop@okaxis',
    })
    expect(parsed).toMatchObject({
      ok: true,
      value: { invoice_prefix: 'FLA', gstin: '27AAPFU0939F1ZV', reminder_days: [1, 7], upi_id: 'shop@okaxis' },
    })
  })
  it.each([
    ['prefixInvalid', { invoice_prefix: 'TOOLONG' }],
    ['upiInvalid', { upi_id: 'shop' }],
    ['reminderDays', { reminder_days: [0] }],
    ['timeInvalid', { reminder_time: '25:00' }],
  ])('refuses %s', (error, over) => {
    expect(parseBillingSettings({ ...DEFAULT_BILLING_SETTINGS, ...over })).toEqual({ ok: false, error })
  })
})

describe('renderPdf', () => {
  const doc = (items: LineItem[], over: Partial<BillingDocument> = {}) =>
    ({
      kind: 'invoice',
      number: 'INV/26-27/0001',
      seller: { name: 'Flologix Automations', address: '12 MG Road\nHyderabad 500001', phone: '+91 90000 00000', email: 'hello@example.com', gstin: '36AAPFU0939F1ZV' },
      customer: { name: 'Vijaya Surveyors', address: 'Plot 4, Banjara Hills', phone: '', email: '', gstin: '' },
      issue_date: '2027-01-01',
      due_date: '2027-01-15',
      currency: 'INR',
      tax_mode: 'cgst_sgst',
      items,
      total: totalsOf(items, 'cgst_sgst').total,
      notes: 'Pay within 15 days.\nThank you.',
      ...over,
    }) as BillingDocument

  it('fits a short invoice on one page and carries a long one over', async () => {
    const short = await renderPdf(doc([item(), item({ description: 'A long description that has to wrap because it says a great deal about the work', quantity: 2.5, unit_price: 1234567.89 })]))
    expect((await PDFDocument.load(short)).getPageCount()).toBe(1)
    const long = await renderPdf(doc(Array.from({ length: 50 }, (_, i) => item({ description: `Line ${i + 1}` }))))
    expect((await PDFDocument.load(long)).getPageCount()).toBe(3)
    if (process.env.PDF_OUT) {
      writeFileSync(`${process.env.PDF_OUT}/short.pdf`, short)
      writeFileSync(`${process.env.PDF_OUT}/long.pdf`, long)
    }
  })

  it('survives text the font cannot print, and says so', async () => {
    const hindi = doc([item({ description: 'सर्वे survey' })])
    expect(hasUnprintableText(hindi)).toBe(true)
    expect(hasUnprintableText(doc([item()]))).toBe(false)
    await expect(renderPdf(hindi)).resolves.toBeInstanceOf(Uint8Array)
  })

  it('names the file after the number', () => {
    expect(pdfName('INV/26-27/0001')).toBe('INV-26-27-0001.pdf')
  })
})
