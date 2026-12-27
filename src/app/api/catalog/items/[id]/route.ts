import { deleteHandler, replaceHandler } from '@/lib/catalog/rows'
import { parseItem } from '@/lib/catalog/validate'

export const PUT = replaceHandler('catalog_items', parseItem)
export const DELETE = deleteHandler('catalog_items')
