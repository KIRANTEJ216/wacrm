import { supabaseAdmin } from '@/lib/automations/admin-client'
import type { LeadSource, ParsedLead } from './types'

/** Stores new leads and returns their ids. A lead already stored is skipped. */
export async function saveLeads(
  source: Pick<LeadSource, 'id' | 'account_id' | 'kind'>,
  leads: ParsedLead[],
  opts: { isTest?: boolean } = {},
): Promise<string[]> {
  if (leads.length === 0) return []
  const { data, error } = await supabaseAdmin()
    .from('leads')
    .upsert(
      leads.map((lead) => ({
        account_id: source.account_id,
        source_id: source.id,
        kind: source.kind,
        external_id: lead.externalId,
        lead_type: lead.leadType,
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        company: lead.company,
        city: lead.city,
        product: lead.product,
        message: lead.message,
        do_not_disturb: lead.doNotDisturb,
        is_test: opts.isTest === true,
        enquired_at: lead.enquiredAt.toISOString(),
        payload: lead.payload,
      })),
      { onConflict: 'source_id,external_id', ignoreDuplicates: true },
    )
    .select('id')
  if (error) throw new Error(error.message)
  return (data ?? []).map((row) => row.id as string)
}
