import type { SupabaseClient } from '@supabase/supabase-js'
import type { CsvRow } from '@/lib/export/csv'
import { fetchAllPages } from '@/lib/supabase/paged-query'
import { LEAD_KIND_NAMES, type Lead } from './types'

/** Every real lead, newest first, ready for a CSV file. */
export async function leadExportRows(db: SupabaseClient): Promise<CsvRow[]> {
  const leads = await fetchAllPages<Lead>((from, to) =>
    db
      .from('leads')
      .select('*')
      .eq('is_test', false)
      .order('enquired_at', { ascending: false })
      .order('id')
      .range(from, to),
  )
  return [
    ['enquired_at', 'source', 'name', 'phone', 'email', 'company', 'city', 'product', 'message', 'status', 'greeting'],
    ...leads.map((l) => [
      l.enquired_at,
      LEAD_KIND_NAMES[l.kind],
      l.name,
      l.phone && `+${l.phone}`,
      l.email,
      l.company,
      l.city,
      l.product,
      l.message,
      l.status,
      l.reply_status,
    ]),
  ]
}
