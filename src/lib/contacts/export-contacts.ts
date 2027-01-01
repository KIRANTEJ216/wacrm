import type { SupabaseClient } from '@supabase/supabase-js'
import type { CsvRow } from '@/lib/export/csv'
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'
import type { Contact } from '@/types'
import { phoneCountryLikePattern } from './phone-country'
import type { ContactReferralSource } from './referral-source'
import { contactSearchFilter, contactSearchPattern } from './search-filter'

export interface ContactFilters {
  search: string
  tagIds: string[]
  countryCode: string | null
}

type ExportContact = Contact & { referral_source?: ContactReferralSource | null }

function loadContacts(db: SupabaseClient, filters: ContactFilters): Promise<ExportContact[]> {
  const term = filters.search.trim()
  const phonePattern = phoneCountryLikePattern(filters.countryCode)
  if (filters.tagIds.length > 0) {
    return fetchAllPages<{ contact: ExportContact }>((from, to) =>
      db.rpc('filter_contacts_by_tags', {
        p_tag_ids: filters.tagIds,
        p_search: contactSearchPattern(term),
        p_phone_pattern: phonePattern,
        p_limit: to - from + 1,
        p_offset: from,
      }),
    ).then((rows) => rows.map((r) => r.contact))
  }
  const searchFilter = contactSearchFilter(term, { includeEmail: true })
  return fetchAllPages<ExportContact>((from, to) => {
    let query = db
      .from('contacts')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)
    if (searchFilter) query = query.or(searchFilter)
    if (phonePattern) query = query.like('phone_normalized', phonePattern)
    return query
  })
}

/**
 * Every contact matching the page's filters, ready for a CSV file. The first
 * five column names are the ones the import reads, so the file can go back in.
 */
export async function contactExportRows(db: SupabaseClient, filters: ContactFilters): Promise<CsvRow[]> {
  const contacts = await loadContacts(db, filters)
  const ids = contacts.map((c) => c.id)
  const [fields, tagRows, valueRows] = await Promise.all([
    fetchAllPages<{ id: string; field_name: string }>((from, to) =>
      db.from('custom_fields').select('id, field_name').order('field_name').order('id').range(from, to),
    ),
    fetchAllInChunks<{ contact_id: string; tags: { name: string } | { name: string }[] | null }, string>(
      ids,
      (slice, from, to) =>
        db.from('contact_tags').select('contact_id, tags(name)').in('contact_id', slice).order('id').range(from, to),
    ),
    fetchAllInChunks<{ contact_id: string; custom_field_id: string; value: string | null }, string>(
      ids,
      (slice, from, to) =>
        db
          .from('contact_custom_values')
          .select('contact_id, custom_field_id, value')
          .in('contact_id', slice)
          .order('id')
          .range(from, to),
    ),
  ])

  const tags = new Map<string, string[]>()
  for (const row of tagRows) {
    const name = (Array.isArray(row.tags) ? row.tags[0] : row.tags)?.name
    if (name) tags.set(row.contact_id, [...(tags.get(row.contact_id) ?? []), name])
  }
  const values = new Map(valueRows.map((v) => [`${v.contact_id}:${v.custom_field_id}`, v.value]))

  return [
    ['phone', 'name', 'email', 'company', 'tags', 'created_at', 'ad_headline', 'ad_url', ...fields.map((f) => f.field_name)],
    ...contacts.map((c) => [
      c.phone,
      c.name,
      c.email,
      c.company,
      (tags.get(c.id) ?? []).join('; '),
      c.created_at,
      c.referral_source?.headline,
      c.referral_source?.source_url,
      ...fields.map((f) => values.get(`${c.id}:${f.id}`)),
    ]),
  ]
}
