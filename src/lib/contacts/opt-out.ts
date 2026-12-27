import type { SupabaseClient } from '@supabase/supabase-js'
import { phoneVariants } from '@/lib/whatsapp/phone-utils'

/**
 * Which of these numbers (digits only) belong to customers who replied STOP.
 * Throws when it can't tell, so nobody is messaged on a failed lookup.
 */
export async function findOptedOutPhones(
  db: SupabaseClient,
  accountId: string,
  phones: string[],
): Promise<Set<string>> {
  const wanted = [...new Set(phones.filter(Boolean))]
  if (wanted.length === 0) return new Set()

  const { data: contacts, error } = await db
    .from('contacts')
    .select('id, phone_normalized')
    .eq('account_id', accountId)
    .in('phone_normalized', [...new Set(wanted.flatMap(phoneVariants))])
  if (error) throw new Error(`Opt-out lookup failed: ${error.message}`)
  if (!contacts || contacts.length === 0) return new Set()

  const { data: optOuts, error: optOutError } = await db
    .from('follow_up_opt_outs')
    .select('contact_id')
    .eq('account_id', accountId)
    .in('contact_id', contacts.map((c) => c.id))
  if (optOutError) throw new Error(`Opt-out lookup failed: ${optOutError.message}`)

  const ids = new Set((optOuts ?? []).map((o) => o.contact_id))
  const stopped = new Set(contacts.filter((c) => ids.has(c.id)).map((c) => c.phone_normalized as string))
  return new Set(wanted.filter((phone) => phoneVariants(phone).some((v) => stopped.has(v))))
}
