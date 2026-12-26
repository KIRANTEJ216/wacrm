import { deleteHandler, replaceHandler } from '@/lib/catalog/rows'
import { parseCategory } from '@/lib/catalog/validate'

export const PUT = replaceHandler('catalog_categories', parseCategory)
export const DELETE = deleteHandler('catalog_categories')
