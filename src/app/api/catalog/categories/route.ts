import { createHandler } from '@/lib/catalog/rows'
import { parseCategory } from '@/lib/catalog/validate'

export const POST = createHandler('catalog_categories', parseCategory)
