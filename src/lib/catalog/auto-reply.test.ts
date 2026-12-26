import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  items: [] as Record<string, unknown>[],
  assignedTo: null as string | null,
  botMessages: [] as { id: string }[],
  failing: '' as string,
  sent: [] as { how: string; args: Record<string, unknown> }[],
}))

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const rows: Record<string, unknown> = {
        catalog_settings: h.settings,
        catalog_categories: [{ id: 'c1', kind: 'service', name: 'Hair', description: null }],
        catalog_items: h.items,
        conversations: { assigned_agent_id: h.assignedTo },
        messages: h.botMessages,
      }
      const result =
        h.failing === table
          ? { data: null, error: { message: 'down' } }
          : { data: rows[table], error: null }
      const builder: Record<string, unknown> = {
        maybeSingle: async () => result,
        then: (resolve: (r: typeof result) => unknown) => resolve(result),
      }
      for (const method of ['select', 'eq', 'gte', 'order', 'limit']) builder[method] = () => builder
      return builder
    },
  }),
}))

vi.mock('@/lib/flows/meta-send', () => {
  const record = (how: string) => async (args: Record<string, unknown>) => {
    if (h.failing === how) throw new Error('Meta said no')
    h.sent.push({ how, args })
  }
  return {
    engineSendText: record('text'),
    engineSendMedia: record('photo'),
    engineSendInteractiveButtons: record('buttons'),
    engineSendInteractiveList: record('list'),
  }
})

import { dispatchCatalogTap, dispatchTextToCatalog } from './auto-reply'

const to = { accountId: 'a', userId: 'u', contactId: 'k', conversationId: 'v' }
const write = (text: string, isFirstInboundMessage = false) =>
  dispatchTextToCatalog({ ...to, text, isFirstInboundMessage, receivedAt: '2026-01-01T00:00:00Z' })
const tap = (replyId: string | null) => dispatchCatalogTap({ ...to, replyId })
const kinds = () => h.sent.map((s) => s.how)

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.settings = {
    enabled: true,
    welcome_message: 'Welcome!',
    services_label: 'Services',
    products_label: 'Products',
    enquiry_message: 'Soon.',
    keywords: ['hi'],
  }
  h.items = [
    { id: 'i1', category_id: 'c1', name: 'Haircut', image_url: '/api/media/x', is_active: true },
  ]
  h.assignedTo = null
  h.botMessages = []
  h.failing = ''
  h.sent = []
})

describe('dispatchTextToCatalog', () => {
  it('greets a first message whatever it says, and later ones on a keyword', async () => {
    expect(await write('do you open on sunday', true)).toBe(true)
    expect(await write('Hi')).toBe(true)
    expect(await write('do you open on sunday')).toBe(false)
    expect(h.sent).toHaveLength(2)
    expect(h.sent[0]).toMatchObject({ how: 'list', args: { bodyText: 'Welcome!', ...to } })
  })

  it.each([
    ['it is switched off', () => (h.settings = { ...h.settings, enabled: false })],
    ['settings were never saved', () => (h.settings = null)],
    ['there is nothing to show', () => (h.items = [])],
    ['a teammate owns the chat', () => (h.assignedTo = 'agent')],
    ['an automation already answered', () => (h.botMessages = [{ id: 'm' }])],
    ['the database is down', () => (h.failing = 'conversations')],
  ])('stays quiet when %s', async (_why, arrange) => {
    arrange()
    expect(await write('hi', true)).toBe(false)
    expect(h.sent).toEqual([])
  })

  it('keeps the message when sending fails, so the AI does not reply too', async () => {
    h.failing = 'list'
    expect(await write('hi')).toBe(true)
  })
})

describe('dispatchCatalogTap', () => {
  it('sends the photo, then the details with buttons', async () => {
    expect(await tap('fla_catalog:item:i1')).toBe(true)
    expect(kinds()).toEqual(['photo', 'buttons'])
  })

  it('still sends the details when the photo fails', async () => {
    h.failing = 'photo'
    expect(await tap('fla_catalog:item:i1')).toBe(true)
    expect(kinds()).toEqual(['buttons'])
  })

  it('confirms an enquiry, even in a chat a teammate owns', async () => {
    h.assignedTo = 'agent'
    expect(await tap('fla_catalog:enquire:i1')).toBe(true)
    expect(h.sent[0]).toMatchObject({ how: 'text', args: { text: '*Haircut*\n\nSoon.' } })
  })

  it('leaves other buttons, and its own when switched off, to the rest of the CRM', async () => {
    expect(await tap('welcome')).toBe(false)
    expect(await tap(null)).toBe(false)
    h.settings = { ...h.settings, enabled: false }
    expect(await tap('fla_catalog:home')).toBe(false)
    expect(h.sent).toEqual([])
  })
})
