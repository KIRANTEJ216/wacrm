import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The next teammate in turn for `key`, or null when nobody can take it.
 * Without `candidates`, everyone who can answer chats takes a turn.
 */
export async function nextInRotation(
  db: SupabaseClient,
  accountId: string,
  key: string,
  candidates?: string[],
): Promise<string | null> {
  const { data, error } = await db.rpc('next_in_rotation', {
    p_account: accountId,
    p_key: key,
    p_candidates: candidates ?? null,
  })
  if (error) throw new Error(error.message)
  return (data as string | null) ?? null
}
