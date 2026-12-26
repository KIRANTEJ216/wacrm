import { createHandler } from '@/lib/catalog/rows'
import { parseItem } from '@/lib/catalog/validate'

export const POST = createHandler('catalog_items', parseItem)
