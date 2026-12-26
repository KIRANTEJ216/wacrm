import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const s = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  rpc: {} as Record<string, unknown>,
}))

/** Tables in memory, with the filters processing uses. */
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    rpc: async (name: string) => ({ data: s.rpc[name] ?? null, error: null }),
    from(table: string) {
      const rows = (s.tables[table] ??= [])
      let patch: Row | null = null
      const filters: ((r: Row) => boolean)[] = []
      const run = () => {
        const hit = rows.filter((r) => filters.every((f) => f(r)))
        if (patch) hit.forEach((r) => Object.assign(r, patch))
        return hit
      }
      const b: Record<string, unknown> = {
        eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), b),
        is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), b),
        // Only the claim uses it: an unfinished lead.
        or: () => (filters.push((r) => r.status === 'received' || r.status === 'processing'), b),
        update: (p: Row) => ((patch = p), b),
        insert: async (row: Row) => {
          if (rows.some((r) => r.id === row.id)) return { error: { code: '23505', message: 'duplicate' } }
          rows.push(row)
          return { error: null }
        },
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        single: async () => ({ data: run()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
      }
      for (const op of ['select', 'limit', 'order']) b[op] = () => b
      return b
    },
  }),
}))
vi.mock('@/lib/api/v1/contacts', () => ({
  resolveAuditUserId: vi.fn(async () => 'owner'),
  findOrCreateContact: vi.fn(async () => ({ id: 'c1', created: false })),
  addContactTags: vi.fn(),
}))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  findOrCreateConversationRow: vi.fn(async () => ({ id: 'v1' })),
}))
vi.mock('@/lib/whatsapp/template-body', () => ({
  resolveTemplateRow: vi.fn(async () => ({
    row: { name: 'hello', status: 'APPROVED', body_text: 'Hi {{1}}, thanks for asking about {{2}} on {{3}}' },
    language: 'en',
  })),
}))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendTemplate: vi.fn() }))

import { addContactTags } from '@/lib/api/v1/contacts'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { processLeads } from './process'

const lead = () => s.tables.leads[0]

beforeEach(() => {
  vi.clearAllMocks()
  s.rpc = { next_in_rotation: 'u2', claim_lead_reply: null }
  s.tables = {
    leads: [
      {
        id: 'l1', account_id: 'a1', source_id: 's1', kind: 'indiamart', lead_type: 'W', name: 'Asha', phone: '919876543210',
        email: 'asha@example.com', product: 'Steel pipes', do_not_disturb: false, is_test: false,
        enquired_at: new Date().toISOString(), status: 'received', reply_status: null,
      },
    ],
    lead_sources: [
      {
        id: 's1', auto_reply: true, template_name: 'hello', template_language: 'en', reply_types: ['W'],
        assign_user_ids: ['u1', 'u2'], pipeline_id: 'p1', stage_id: 'st1',
      },
    ],
    contacts: [{ id: 'c1', name: null, phone: '+919876543210', email: 'old@example.com' }],
    conversations: [{ id: 'v1', assigned_agent_id: null, last_message_at: null }],
    accounts: [{ id: 'a1', default_currency: 'INR' }],
    profiles: [{ id: 'prof2', user_id: 'u2', account_id: 'a1' }],
  }
})

it('adds the contact details, note, assignee, deal, greeting and tag', async () => {
  await processLeads(['l1'])
  expect(lead()).toMatchObject({ status: 'done', reply_status: 'sent', contact_id: 'c1', conversation_id: 'v1' })
  // The missing name is filled in; the email someone saved is kept.
  expect(s.tables.contacts[0]).toMatchObject({ name: 'Asha', email: 'old@example.com' })
  expect(s.tables.contact_notes[0]).toMatchObject({ id: 'l1', note_text: 'IndiaMART: Steel pipes' })
  expect(s.tables.conversations[0]).toMatchObject({ assigned_agent_id: 'u2', last_message_text: 'IndiaMART: Steel pipes' })
  expect(s.tables.deals[0]).toMatchObject({ stage_id: 'st1', assigned_to: 'prof2', currency: 'INR', title: 'Asha – Steel pipes' })
  expect(engineSendTemplate).toHaveBeenCalledWith(
    expect.objectContaining({ templateName: 'hello', params: ['Asha', 'Steel pipes', 'IndiaMART'], contactId: 'c1' }),
  )
  expect(addContactTags).toHaveBeenCalledWith(expect.anything(), 'a1', 'owner', 'c1', ['IndiaMART'])
})

it('handles a finished lead only once', async () => {
  await processLeads(['l1', 'l1'])
  expect(engineSendTemplate).toHaveBeenCalledTimes(1)
})

it('leaves an assigned chat and an open deal as they are', async () => {
  s.tables.conversations[0] = { id: 'v1', assigned_agent_id: 'u9', last_message_at: 'x', last_message_text: 'Hello' }
  s.tables.deals = [{ id: 'd1', account_id: 'a1', contact_id: 'c1', pipeline_id: 'p1', status: 'open' }]
  await processLeads(['l1'])
  expect(s.tables.conversations[0]).toMatchObject({ assigned_agent_id: 'u9', last_message_text: 'Hello' })
  expect(s.tables.deals).toHaveLength(1)
  expect(lead().status).toBe('done')
})

it('gives a lead without a number to a person', async () => {
  lead().phone = null
  await processLeads(['l1'])
  expect(lead()).toMatchObject({ status: 'needs_person', reason: 'no_phone' })
  expect(engineSendTemplate).not.toHaveBeenCalled()
})

it('records why no greeting was sent', async () => {
  s.rpc.claim_lead_reply = 'opted_out'
  await processLeads(['l1'])
  expect(lead()).toMatchObject({ status: 'done', reply_status: 'skipped', reply_reason: 'opted_out' })
  expect(engineSendTemplate).not.toHaveBeenCalled()
})

it('never sends again after an interrupted send', async () => {
  Object.assign(lead(), { status: 'processing', reply_status: 'sending' })
  await processLeads(['l1'])
  expect(lead()).toMatchObject({ status: 'done', reply_status: 'failed', reply_reason: 'interrupted' })
  expect(engineSendTemplate).not.toHaveBeenCalled()
})

it('keeps the lead when WhatsApp refuses the greeting', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(engineSendTemplate).mockRejectedValueOnce(new Error('not on WhatsApp'))
  await processLeads(['l1'])
  expect(lead()).toMatchObject({ status: 'done', reply_status: 'failed', reply_reason: 'send_failed', error: 'not on WhatsApp' })
})
