import type { SupabaseClient } from '@supabase/supabase-js'
import { getT } from '@/lib/i18n/translate'
import type { Catalog, CatalogCategory, CatalogItem, CatalogSettings } from './types'

const t = getT('CatalogBot')

export const SETTINGS_COLUMNS =
  'enabled, welcome_message, services_label, products_label, enquiry_message, keywords'

/** What an account that has never saved its settings starts from. */
export function defaultCatalogSettings(): CatalogSettings {
  return {
    enabled: false,
    welcome_message: t('defaultWelcome'),
    services_label: t('defaultServices'),
    products_label: t('defaultProducts'),
    enquiry_message: t('defaultEnquiry'),
    keywords: t('defaultKeywords')
      .split(',')
      .map((k) => k.trim()),
  }
}

export async function loadCatalogSettings(
  db: SupabaseClient,
  accountId: string,
): Promise<CatalogSettings> {
  const { data, error } = await db
    .from('catalog_settings')
    .select(SETTINGS_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as CatalogSettings | null) ?? defaultCatalogSettings()
}

export async function loadCatalogContent(
  db: SupabaseClient,
  accountId: string,
): Promise<Pick<Catalog, 'categories' | 'items'>> {
  const [categories, items] = await Promise.all([
    db
      .from('catalog_categories')
      .select('id, kind, name, description')
      .eq('account_id', accountId)
      .order('created_at'),
    db
      .from('catalog_items')
      .select('id, category_id, name, price_text, description, image_url, is_active')
      .eq('account_id', accountId)
      .order('created_at'),
  ])
  const error = categories.error ?? items.error
  if (error) throw new Error(error.message)
  return {
    categories: (categories.data ?? []) as CatalogCategory[],
    items: (items.data ?? []) as CatalogItem[],
  }
}
