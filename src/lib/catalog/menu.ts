// Pure half of the catalog auto-reply: turns a catalog plus what the
// customer tapped or typed into the WhatsApp message to send. No I/O, so
// the Catalog page uses the same code for its preview.

import { getT } from '@/lib/i18n/translate'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import type {
  Catalog,
  CatalogCategory,
  CatalogItem,
  CatalogKind,
} from './types'

const t = getT('CatalogBot')

/** Reserved, so a tap on our menu is never mistaken for a Flow's button. */
const PREFIX = 'fla_catalog:'
const ROW_TITLE_MAX = 24
const ROW_DESCRIPTION_MAX = 72
const BODY_MAX = 1024
/** WhatsApp allows 10 rows; two are kept for "More" and "Main menu". */
export const PAGE_SIZE = 8

export type CatalogTarget =
  | { screen: 'home' }
  | { screen: 'kind'; kind: CatalogKind; page: number }
  | { screen: 'category'; id: string; page: number }
  | { screen: 'item'; id: string }
  | { screen: 'enquire'; id: string | null }

export interface CatalogReply {
  /** Sent first, on its own, when the item has a photo. */
  imageUrl?: string
  message: { kind: 'text'; body: string } | InteractiveMessagePayload
}

export function isCatalogReplyId(id: string | null | undefined): id is string {
  return !!id && id.startsWith(PREFIX)
}

export function encodeTarget(target: CatalogTarget): string {
  switch (target.screen) {
    case 'home':
      return `${PREFIX}home`
    case 'kind':
      return `${PREFIX}kind:${target.kind}:${target.page}`
    case 'category':
      return `${PREFIX}category:${target.id}:${target.page}`
    case 'item':
      return `${PREFIX}item:${target.id}`
    case 'enquire':
      return `${PREFIX}enquire:${target.id ?? ''}`
  }
}

/** Anything unreadable opens the main menu rather than leaving silence. */
export function decodeTarget(replyId: string): CatalogTarget {
  const [screen, value = '', rawPage = '0'] = replyId.slice(PREFIX.length).split(':')
  const page = /^\d{1,4}$/.test(rawPage) ? Number(rawPage) : 0
  if (screen === 'kind' && (value === 'service' || value === 'product')) {
    return { screen: 'kind', kind: value, page }
  }
  if (screen === 'category' && value) return { screen: 'category', id: value, page }
  if (screen === 'item' && value) return { screen: 'item', id: value }
  if (screen === 'enquire') return { screen: 'enquire', id: value || null }
  return { screen: 'home' }
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  // Iterates by code point so an emoji is never cut in half.
  for (const ch of text) {
    if (out.length + ch.length > max - 1) break
    out += ch
  }
  return `${out.trimEnd()}…`
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function visibleItems(catalog: Catalog, categoryId: string): CatalogItem[] {
  return catalog.items.filter((i) => i.is_active && i.category_id === categoryId)
}

/** Categories with nothing to show are hidden from customers. */
function visibleCategories(catalog: Catalog, kind?: CatalogKind): CatalogCategory[] {
  return catalog.categories.filter(
    (c) => (!kind || c.kind === kind) && visibleItems(catalog, c.id).length > 0,
  )
}

export function hasVisibleItems(catalog: Catalog): boolean {
  return visibleCategories(catalog).length > 0
}

/**
 * What a typed message asks for, or null if it isn't a menu request.
 * Whole-message matches only: "hi" opens the menu, "hi, my order is late"
 * is left for a person or the AI.
 */
export function matchText(catalog: Catalog, text: string): CatalogTarget | null {
  const wanted = normalizeText(text)
  if (!wanted) return null
  const { settings } = catalog
  const same = (value: string) => normalizeText(value) === wanted

  if (same(settings.services_label) && visibleCategories(catalog, 'service').length > 0) {
    return { screen: 'kind', kind: 'service', page: 0 }
  }
  if (same(settings.products_label) && visibleCategories(catalog, 'product').length > 0) {
    return { screen: 'kind', kind: 'product', page: 0 }
  }
  const categories = visibleCategories(catalog)
  const category = categories.find((c) => same(c.name))
  if (category) return { screen: 'category', id: category.id, page: 0 }
  const item = categories
    .flatMap((c) => visibleItems(catalog, c.id))
    .find((i) => same(i.name))
  if (item) return { screen: 'item', id: item.id }
  return settings.keywords.some(same) ? { screen: 'home' } : null
}

interface Row {
  id: string
  title: string
  description?: string
}

function listMessage(args: {
  body: string
  rows: Row[]
  page: number
  pageTarget: (page: number) => CatalogTarget
  /** Extra last row, e.g. "Main menu". */
  tail: Row
}): InteractiveMessagePayload {
  const lastPage = Math.max(0, Math.ceil(args.rows.length / PAGE_SIZE) - 1)
  const page = Math.min(args.page, lastPage)
  const rows = args.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  if (page < lastPage) {
    rows.push({ id: encodeTarget(args.pageTarget(page + 1)), title: t('more') })
  }
  rows.push(args.tail)
  return {
    kind: 'list',
    body: clip(args.body, BODY_MAX),
    button_label: t('viewOptions'),
    sections: [{ rows }],
  }
}

const homeRow = (): Row => ({ id: encodeTarget({ screen: 'home' }), title: t('mainMenu') })
const talkRow = (): Row => ({
  id: encodeTarget({ screen: 'enquire', id: null }),
  title: t('talkToUs'),
})

function categoryScreen(
  catalog: Catalog,
  category: CatalogCategory,
  page: number,
  opts: { body: string; tail: Row },
): InteractiveMessagePayload {
  return listMessage({
    body: opts.body,
    page,
    pageTarget: (p) => ({ screen: 'category', id: category.id, page: p }),
    tail: opts.tail,
    rows: visibleItems(catalog, category.id).map((item) => {
      const detail = [item.price_text, item.description]
        .filter(Boolean)
        .join(' · ')
        .replace(/\s+/g, ' ')
      return {
        id: encodeTarget({ screen: 'item', id: item.id }),
        title: clip(item.name, ROW_TITLE_MAX),
        ...(detail ? { description: clip(detail, ROW_DESCRIPTION_MAX) } : {}),
      }
    }),
  })
}

function kindScreen(
  catalog: Catalog,
  kind: CatalogKind,
  page: number,
  opts: { body: string; tail: Row },
): InteractiveMessagePayload {
  const categories = visibleCategories(catalog, kind)
  // A list with one choice is a wasted tap.
  if (categories.length === 1) return categoryScreen(catalog, categories[0], page, opts)
  return listMessage({
    body: opts.body,
    page,
    pageTarget: (p) => ({ screen: 'kind', kind, page: p }),
    tail: opts.tail,
    rows: categories.map((c) => ({
      id: encodeTarget({ screen: 'category', id: c.id, page: 0 }),
      title: clip(c.name, ROW_TITLE_MAX),
      ...(c.description ? { description: clip(c.description, ROW_DESCRIPTION_MAX) } : {}),
    })),
  })
}

function homeScreen(catalog: Catalog): InteractiveMessagePayload {
  const { settings } = catalog
  const hasServices = visibleCategories(catalog, 'service').length > 0
  const hasProducts = visibleCategories(catalog, 'product').length > 0
  if (hasServices && hasProducts) {
    return {
      kind: 'buttons',
      body: settings.welcome_message,
      buttons: [
        {
          id: encodeTarget({ screen: 'kind', kind: 'service', page: 0 }),
          title: settings.services_label,
        },
        {
          id: encodeTarget({ screen: 'kind', kind: 'product', page: 0 }),
          title: settings.products_label,
        },
        talkRow(),
      ],
    }
  }
  return kindScreen(catalog, hasServices ? 'service' : 'product', 0, {
    body: settings.welcome_message,
    tail: talkRow(),
  })
}

/** Null when there is nothing to show at all. */
export function buildReply(catalog: Catalog, target: CatalogTarget): CatalogReply | null {
  if (!hasVisibleItems(catalog)) return null
  const { settings } = catalog
  const categories = visibleCategories(catalog)
  const findItem = (id: string | null) =>
    categories.flatMap((c) => visibleItems(catalog, c.id)).find((i) => i.id === id)

  if (target.screen === 'enquire') {
    const item = findItem(target.id)
    const body = item ? `*${item.name}*\n\n${settings.enquiry_message}` : settings.enquiry_message
    return { message: { kind: 'text', body } }
  }

  if (target.screen === 'item') {
    const item = findItem(target.id)
    if (item) {
      const heading = `*${item.name}*${item.price_text ? `\n${item.price_text}` : ''}`
      return {
        ...(item.image_url ? { imageUrl: item.image_url } : {}),
        message: {
          kind: 'buttons',
          body: clip([heading, item.description].filter(Boolean).join('\n\n'), BODY_MAX),
          buttons: [
            { id: encodeTarget({ screen: 'enquire', id: item.id }), title: t('interested') },
            {
              id: encodeTarget({ screen: 'category', id: item.category_id, page: 0 }),
              title: t('seeMore'),
            },
            homeRow(),
          ],
        },
      }
    }
  }

  if (target.screen === 'category') {
    const category = categories.find((c) => c.id === target.id)
    if (category) {
      return {
        message: categoryScreen(catalog, category, target.page, {
          body: `*${category.name}*\n${t('chooseItem')}`,
          tail: homeRow(),
        }),
      }
    }
  }

  if (target.screen === 'kind' && visibleCategories(catalog, target.kind).length > 0) {
    const label = target.kind === 'service' ? settings.services_label : settings.products_label
    return {
      message: kindScreen(catalog, target.kind, target.page, {
        body: `*${label}*\n${t('chooseItem')}`,
        tail: homeRow(),
      }),
    }
  }

  // Home, or a button from an old message whose item has since gone.
  return { message: homeScreen(catalog) }
}
