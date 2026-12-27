import { getT } from '@/lib/i18n/translate'
import { isUuid } from '@/lib/api/v1/pagination'
import { parseMediaUrl } from '@/lib/storage/media-ref'
import {
  CATALOG_LIMITS as MAX,
  type CatalogItem,
  type CatalogKind,
  type CatalogSettings,
} from './types'

const t = getT('Api')

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

class Invalid extends Error {}

function parse<T>(body: unknown, read: (b: Record<string, unknown>) => T): Parsed<T> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: t('common.invalidJson') }
  }
  try {
    return { ok: true, value: read(body as Record<string, unknown>) }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}

function optional(value: unknown, max: number, field: string): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length > max) {
    throw new Invalid(t('catalog.tooLong', { field: t(`catalog.fields.${field}`), max }))
  }
  return text || null
}

function required(value: unknown, max: number, field: string): string {
  const text = optional(value, max, field)
  if (!text) throw new Invalid(t('catalog.required', { field: t(`catalog.fields.${field}`) }))
  return text
}

export function parseSettings(body: unknown): Parsed<CatalogSettings> {
  return parse(body, (b) => {
    const services_label = required(b.services_label, MAX.label, 'servicesLabel')
    const products_label = required(b.products_label, MAX.label, 'productsLabel')
    const words = Array.isArray(b.keywords) ? b.keywords : []
    const keywords = [
      ...new Set(
        words
          .map((k) => optional(k, MAX.keyword, 'keyword')?.toLowerCase())
          .filter((k): k is string => !!k),
      ),
    ]
    if (keywords.length > MAX.keywords) {
      throw new Invalid(t('catalog.tooManyKeywords', { max: MAX.keywords }))
    }
    return {
      enabled: b.enabled === true,
      welcome_message: required(b.welcome_message, MAX.message, 'welcomeMessage'),
      services_label,
      products_label,
      enquiry_message: required(b.enquiry_message, MAX.message, 'enquiryMessage'),
      keywords,
    }
  })
}

export function parseCategory(
  body: unknown,
): Parsed<{ kind: CatalogKind; name: string; description: string | null }> {
  return parse(body, (b) => ({
    kind: b.kind === 'product' ? 'product' : 'service',
    name: required(b.name, MAX.categoryName, 'name'),
    description: optional(b.description, MAX.categoryDescription, 'description'),
  }))
}

export function parseItem(body: unknown, accountId: string): Parsed<Omit<CatalogItem, 'id'>> {
  return parse(body, (b) => {
    if (typeof b.category_id !== 'string' || !isUuid(b.category_id)) {
      throw new Invalid(t('catalog.categoryMissing'))
    }
    const image_url = typeof b.image_url === 'string' && b.image_url ? b.image_url : null
    if (image_url) {
      const owner = parseMediaUrl(image_url)?.owner
      if (owner?.kind !== 'account' || owner.id !== accountId.toLowerCase()) {
        throw new Invalid(t('catalog.imageInvalid'))
      }
    }
    return {
      category_id: b.category_id,
      name: required(b.name, MAX.itemName, 'name'),
      price_text: optional(b.price_text, MAX.price, 'price'),
      description: optional(b.description, MAX.itemDescription, 'description'),
      image_url,
      is_active: b.is_active !== false,
    }
  })
}
