import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { findOptedOutPhones } from './opt-out'

function fakeDb(contacts: { id: string; phone_normalized: string }[], stopped: string[], fail?: string) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = { select: () => b, eq: () => b }
      b.in = async (_col: string, values: string[]) => {
        if (table === fail) return { data: null, error: { message: 'denied' } }
        return {
          data:
            table === 'contacts'
              ? contacts.filter((c) => values.includes(c.phone_normalized))
              : stopped.filter((id) => values.includes(id)).map((contact_id) => ({ contact_id })),
          error: null,
        }
      }
      return b
    },
  } as unknown as SupabaseClient
}
const contacts = [
  { id: 'c1', phone_normalized: '919876543210' },
  { id: 'c2', phone_normalized: '919876543211' },
]

it('returns only the numbers of customers who said STOP', async () => {
  const phones = ['919876543210', '919876543211', '919999999999']
  expect(await findOptedOutPhones(fakeDb(contacts, ['c2']), 'a1', phones)).toEqual(new Set(['919876543211']))
  expect(await findOptedOutPhones(fakeDb(contacts, ['c2']), 'a1', [])).toEqual(new Set())
})

it.each(['contacts', 'follow_up_opt_outs'])('throws when %s cannot be read', async (table) => {
  await expect(findOptedOutPhones(fakeDb(contacts, ['c2'], table), 'a1', ['919876543210'])).rejects.toThrow('denied')
})
