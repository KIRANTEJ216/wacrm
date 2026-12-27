export type CatalogKind = 'service' | 'product'

export interface CatalogSettings {
  enabled: boolean
  welcome_message: string
  services_label: string
  products_label: string
  enquiry_message: string
  keywords: string[]
}

export interface CatalogCategory {
  id: string
  kind: CatalogKind
  name: string
  description: string | null
}

export interface CatalogItem {
  id: string
  category_id: string
  name: string
  price_text: string | null
  description: string | null
  image_url: string | null
  is_active: boolean
}

export interface Catalog {
  settings: CatalogSettings
  categories: CatalogCategory[]
  items: CatalogItem[]
}

/**
 * Longest text accepted per field, matching the CHECKs in migration 090.
 * Messages, labels and category fields are WhatsApp's own limits.
 */
export const CATALOG_LIMITS = {
  message: 1024,
  label: 20,
  keywords: 50,
  keyword: 60,
  categoryName: 24,
  categoryDescription: 72,
  itemName: 80,
  price: 40,
  itemDescription: 800,
} as const
