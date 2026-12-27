import { describe, expect, it } from 'vitest'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import {
  buildReply,
  decodeTarget,
  encodeTarget,
  isCatalogReplyId,
  matchText,
  type CatalogTarget,
} from './menu'
import type { Catalog, CatalogItem } from './types'

function item(id: string, category_id: string, over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id,
    category_id,
    name: `Item ${id}`,
    price_text: null,
    description: null,
    image_url: null,
    is_active: true,
    ...over,
  }
}

function catalog(over: Partial<Catalog> = {}): Catalog {
  return {
    settings: {
      enabled: true,
      welcome_message: 'Welcome!',
      services_label: 'Our services',
      products_label: 'Our products',
      enquiry_message: 'We will message you.',
      keywords: ['hi', 'menu', 'नमस्ते'],
    },
    categories: [
      { id: 'c1', kind: 'service', name: 'Hair', description: 'Cuts and colour' },
      { id: 'c2', kind: 'service', name: 'Skin', description: null },
      { id: 'c3', kind: 'product', name: 'Shampoo', description: null },
      { id: 'c4', kind: 'product', name: 'Empty', description: null },
    ],
    items: [
      item('i1', 'c1', { name: 'Haircut', price_text: '₹500', description: 'Wash included' }),
      item('i2', 'c2', { name: 'Facial' }),
      item('i3', 'c3', { name: 'Herbal', image_url: '/api/media/x' }),
      item('i4', 'c4', { is_active: false }),
    ],
    ...over,
  }
}

function options(c: Catalog, target: CatalogTarget) {
  const message = buildReply(c, target)!.message
  if (message.kind === 'text') throw new Error('expected an interactive message')
  expect(validateInteractivePayload(message)).toEqual({ ok: true })
  return message.kind === 'buttons' ? message.buttons : message.sections.flatMap((s) => s.rows)
}

describe('catalog menu', () => {
  it('walks from the welcome message to an enquiry by tapping', () => {
    const c = catalog()
    const tap = (list: { id: string; title: string }[], title: string) =>
      decodeTarget(list.find((o) => o.title === title)!.id)

    const home = options(c, { screen: 'home' })
    expect(home.map((o) => o.title)).toEqual(['Our services', 'Our products', 'Talk to us'])

    const services = options(c, tap(home, 'Our services'))
    expect(services.map((o) => o.title)).toEqual(['Hair', 'Skin', 'Main menu'])

    const hair = options(c, tap(services, 'Hair'))
    expect(hair[0]).toMatchObject({ title: 'Haircut', description: '₹500 · Wash included' })

    const detail = buildReply(c, tap(hair, 'Haircut'))!
    expect(detail.message.body).toBe('*Haircut*\n₹500\n\nWash included')

    const enquiry = buildReply(c, tap(options(c, tap(hair, 'Haircut')), "I'm interested"))!
    expect(enquiry.message).toEqual({ kind: 'text', body: '*Haircut*\n\nWe will message you.' })
  })

  it('hides empty categories and skips a list with a single category', () => {
    const products = options(catalog(), { screen: 'kind', kind: 'product', page: 0 })
    expect(products.map((o) => o.title)).toEqual(['Herbal', 'Main menu'])
  })

  it('goes straight to the list when there is only one kind', () => {
    const c = catalog({ categories: catalog().categories.filter((x) => x.kind === 'service') })
    const message = buildReply(c, { screen: 'home' })!.message
    expect(message).toMatchObject({ kind: 'list', body: 'Welcome!' })
    expect(options(c, { screen: 'home' }).map((o) => o.title)).toEqual(['Hair', 'Skin', 'Talk to us'])
  })

  it('pages long lists within the 10-row limit and reaches every item', () => {
    const items = Array.from({ length: 20 }, (_, n) => item(`x${n}`, 'c1'))
    const c = catalog({ items })
    const seen: string[] = []
    let target: CatalogTarget = { screen: 'category', id: 'c1', page: 0 }
    for (let hop = 0; hop < 10; hop++) {
      const rows = options(c, target)
      seen.push(...rows.map((r) => r.title).filter((x) => x.startsWith('Item')))
      const more = rows.find((r) => r.title === 'More')
      if (!more) break
      target = decodeTarget(more.id)
    }
    expect(seen).toEqual(items.map((i) => i.name))
  })

  it('keeps the longest allowed text inside WhatsApp limits', () => {
    const c = catalog({
      items: [
        item('i1', 'c1', {
          name: '💇'.repeat(40),
          price_text: '₹'.repeat(40),
          description: 'd'.repeat(800),
        }),
      ],
    })
    c.settings.welcome_message = 'w'.repeat(1024)
    options(c, { screen: 'home' })
    options(c, { screen: 'item', id: 'i1' })
    const [row] = options(c, { screen: 'category', id: 'c1', page: 0 })
    expect(row.title).toBe(`${'💇'.repeat(11)}…`)
  })

  it('opens the main menu when an old button points at something deleted', () => {
    expect(buildReply(catalog(), { screen: 'item', id: 'gone' })!.message.body).toBe('Welcome!')
    expect(buildReply(catalog(), { screen: 'category', id: 'gone', page: 0 })!.message.body).toBe('Welcome!')
  })

  it('has nothing to send when no item is visible', () => {
    expect(buildReply(catalog({ items: [] }), { screen: 'home' })).toBeNull()
  })
})

describe('reply ids', () => {
  it('round-trip', () => {
    const targets: CatalogTarget[] = [
      { screen: 'home' },
      { screen: 'kind', kind: 'product', page: 2 },
      { screen: 'category', id: 'c1', page: 1 },
      { screen: 'item', id: 'i1' },
      { screen: 'enquire', id: null },
      { screen: 'enquire', id: 'i1' },
    ]
    for (const target of targets) expect(decodeTarget(encodeTarget(target))).toEqual(target)
  })

  it('ignores ids that belong to flows and falls back to home on garbage', () => {
    expect(isCatalogReplyId('welcome')).toBe(false)
    expect(isCatalogReplyId(null)).toBe(false)
    expect(decodeTarget('fla_catalog:kind:nope:-1')).toEqual({ screen: 'home' })
  })
})

describe('matchText', () => {
  it.each([
    ['Hi!', { screen: 'home' }],
    ['  MENU ', { screen: 'home' }],
    ['नमस्ते', { screen: 'home' }],
    ['our services', { screen: 'kind', kind: 'service', page: 0 }],
    ['skin', { screen: 'category', id: 'c2', page: 0 }],
    ['Haircut?', { screen: 'item', id: 'i1' }],
  ])('%s', (text, target) => {
    expect(matchText(catalog(), text)).toEqual(target)
  })

  it.each(['hi, my order is late', 'empty', '👍', ''])('leaves "%s" alone', (text) => {
    expect(matchText(catalog(), text)).toBeNull()
  })
})
