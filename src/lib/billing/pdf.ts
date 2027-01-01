import { readFile } from 'node:fs/promises'
import path from 'node:path'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import { formatMoney, lineAmount, totalsOf } from './calc'
import type { BillingDocument, Party } from './types'

// Draws a quotation or invoice on A4. The font has the rupee sign and accented
// Latin letters, but no Indian scripts: see `hasUnprintableText`.

const WIDTH = 595.28
const HEIGHT = 841.89
const MARGIN = 48
const RIGHT = WIDTH - MARGIN
const BOTTOM = 64
const INK = rgb(0.067, 0.067, 0.067)
const GREY = rgb(0.42, 0.42, 0.42)
const LINE = rgb(0.86, 0.86, 0.86)
const GREEN = rgb(0.071, 0.722, 0.525)

const fontFile = (name: string) => readFile(path.join(process.cwd(), 'src/assets/fonts', name))

/** DM Sans covers Latin and general punctuation. Everything else prints as nothing. */
const UNPRINTABLE = /[^\u0020-\u024f\u2010-\u2027\u2030-\u203a\u20ac\u20b9\u2122\n]/gu

const printable = (text: string) => text.normalize('NFC').replace(/\s*\r?\n\s*/g, '\n').replace(/\t/g, ' ').replace(UNPRINTABLE, '')

export function hasUnprintableText(doc: Pick<BillingDocument, 'seller' | 'customer' | 'items' | 'notes'>): boolean {
  const all = [
    ...Object.values(doc.seller),
    ...Object.values(doc.customer),
    ...doc.items.flatMap((i) => [i.description, i.hsn]),
    doc.notes ?? '',
  ].join('\n')
  const text = all.normalize('NFC').replace(/[\r\t]/g, ' ')
  return text.replace(UNPRINTABLE, '') !== text
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of printable(text).split('\n')) {
    let line = ''
    for (const word of paragraph.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next
        continue
      }
      if (line) lines.push(line)
      line = ''
      // A word wider than the column, such as a long web address.
      for (const char of word) {
        if (line && font.widthOfTextAtSize(line + char, size) > width) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

const showDate = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  )

const quantity = (n: number) => String(Math.round(n * 1000) / 1000)

export async function renderPdf(doc: BillingDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const [regularBytes, boldBytes] = await Promise.all([fontFile('DMSans-Regular.ttf'), fontFile('DMSans-Bold.ttf')])
  const regular = await pdf.embedFont(regularBytes, { subset: true })
  const bold = await pdf.embedFont(boldBytes, { subset: true })

  const isInvoice = doc.kind === 'invoice'
  const taxed = doc.tax_mode !== 'none'
  const title = !isInvoice ? 'Quotation' : taxed && doc.seller.gstin ? 'Tax invoice' : 'Invoice'
  pdf.setTitle(`${title} ${doc.number}`)
  pdf.setAuthor(printable(doc.seller.name))

  let page = pdf.addPage([WIDTH, HEIGHT])
  let y = HEIGHT - MARGIN

  interface Style {
    size?: number
    font?: PDFFont
    color?: typeof INK
    /** Ends at x instead of starting there. */
    end?: boolean
  }
  const write = (value: string, x: number, at: number, { size = 9.5, font = regular, color = INK, end }: Style = {}) => {
    const text = printable(value)
    page.drawText(text, { x: end ? x - font.widthOfTextAtSize(text, size) : x, y: at, size, font, color })
  }
  const rule = (at: number, from = MARGIN) =>
    page.drawLine({ start: { x: from, y: at }, end: { x: RIGHT, y: at }, thickness: 0.7, color: LINE })
  const room = (height: number) => {
    if (y - height >= BOTTOM) return false
    page = pdf.addPage([WIDTH, HEIGHT])
    y = HEIGHT - MARGIN
    return true
  }

  // Name and number.
  page.drawRectangle({ x: MARGIN, y: y - 2, width: 28, height: 3, color: GREEN })
  y -= 26
  write(title, RIGHT, y, { size: 20, font: bold, end: true })
  for (const line of wrap(doc.seller.name, bold, 15, 290)) {
    write(line, MARGIN, y, { size: 15, font: bold })
    y -= 18
  }
  let left = y
  const details = (party: Party, x: number, from: number, width: number) => {
    let at = from
    const lines = [party.address, party.phone, party.email, party.gstin && `GSTIN ${party.gstin}`].filter(Boolean)
    for (const line of lines.flatMap((v) => wrap(v, regular, 9.5, width))) {
      write(line, x, at, { color: GREY })
      at -= 13
    }
    return at
  }
  left = details(doc.seller, MARGIN, left, 290)
  const facts: [string, string][] = [
    ['Number', doc.number],
    ['Date', showDate(doc.issue_date)],
  ]
  if (doc.due_date) facts.push([isInvoice ? 'Due date' : 'Valid until', showDate(doc.due_date)])
  let right = HEIGHT - MARGIN - 48
  for (const [label, value] of facts) {
    write(label, 400, right, { color: GREY })
    write(value, RIGHT, right, { font: bold, end: true })
    right -= 15
  }
  y = Math.min(left, right) - 14
  rule(y)
  y -= 20

  write(isInvoice ? 'Bill to' : 'Prepared for', MARGIN, y, { color: GREY })
  y -= 15
  for (const line of wrap(doc.customer.name, bold, 11, RIGHT - MARGIN)) {
    write(line, MARGIN, y, { size: 11, font: bold })
    y -= 15
  }
  y = details(doc.customer, MARGIN, y, RIGHT - MARGIN) - 14

  // Items. The number columns end at these points.
  const columns = taxed
    ? { hsn: 268, quantity: 350, price: 425, tax: 462 }
    : { hsn: 290, quantity: 380, price: 460, tax: 0 }
  const showHsn = doc.items.some((i) => i.hsn)
  const descriptionWidth = (showHsn ? columns.hsn : columns.quantity - 40) - MARGIN - 12
  const head = () => {
    page.drawRectangle({ x: MARGIN, y: y - 7, width: RIGHT - MARGIN, height: 22, color: INK })
    const style = { size: 9, font: bold, color: rgb(1, 1, 1) }
    write('Item', MARGIN + 8, y, style)
    if (showHsn) write('HSN/SAC', columns.hsn, y, style)
    write('Qty', columns.quantity, y, { ...style, end: true })
    write('Price', columns.price, y, { ...style, end: true })
    if (taxed) write('GST', columns.tax, y, { ...style, end: true })
    write('Amount', RIGHT - 8, y, { ...style, end: true })
    y -= 24
  }
  const plain = (n: number) => formatMoney(n, doc.currency).replace(/^(₹|[A-Z]{3} )/, '')
  // Long amounts shrink to stay in their column.
  const fit = (value: string, x: number, width: number) => {
    const size = Math.min(9.5, (9.5 * width) / regular.widthOfTextAtSize(value, 9.5))
    write(value, x, y, { end: true, size })
  }
  head()
  for (const item of doc.items) {
    const lines = wrap(item.description, regular, 9.5, descriptionWidth)
    const height = lines.length * 13 + 10
    if (room(height)) {
      y -= 10
      head()
    }
    if (showHsn) write(item.hsn, columns.hsn, y)
    fit(quantity(item.quantity), columns.quantity, 38)
    fit(plain(item.unit_price), columns.price, 68)
    if (taxed) fit(`${quantity(item.tax_rate)}%`, columns.tax, 32)
    fit(plain(lineAmount(item)), RIGHT - 8, 76)
    for (const line of lines) {
      write(line, MARGIN + 8, y)
      y -= 13
    }
    rule(y + 3)
    y -= 12
  }

  // Totals.
  const totals = totalsOf(doc.items, doc.tax_mode)
  room(totals.taxes.length * 16 + 60)
  y -= 4
  const sum = (label: string, value: number) => {
    write(label, 350, y, { color: GREY })
    write(formatMoney(value, doc.currency), RIGHT - 8, y, { end: true })
    y -= 16
  }
  if (totals.taxes.length > 0) {
    sum('Subtotal', totals.subtotal)
    for (const tax of totals.taxes) sum(`${tax.label} ${quantity(tax.rate)}%`, tax.amount)
  }
  rule(y + 8, 350)
  y -= 10
  write('Total', 350, y, { size: 13, font: bold })
  write(formatMoney(Number(doc.total), doc.currency), RIGHT - 8, y, { size: 13, font: bold, end: true })
  y -= 34

  if (doc.notes) {
    room(45)
    write('Notes and terms', MARGIN, y, { font: bold })
    y -= 15
    for (const line of wrap(doc.notes, regular, 9, RIGHT - MARGIN)) {
      room(13)
      write(line, MARGIN, y, { size: 9, color: GREY })
      y -= 13
    }
  }

  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    page = p
    write(`${doc.number}`, MARGIN, 32, { size: 8, color: GREY })
    write(`Page ${i + 1} of ${pages.length}`, RIGHT, 32, { size: 8, color: GREY, end: true })
  })
  return pdf.save()
}

export const pdfName = (number: string) => `${number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`
