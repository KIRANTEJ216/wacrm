import { beforeEach, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ source: null as unknown, error: null as unknown }))
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (task: () => unknown) => void task(),
}))
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => {
    const b: Record<string, unknown> = { maybeSingle: async () => ({ data: s.source, error: s.error }) }
    for (const op of ['from', 'select', 'eq']) b[op] = () => b
    return b
  },
}))
vi.mock('@/lib/leads/intake', () => ({ saveLeads: vi.fn(async (_source, leads: unknown[]) => leads.map((_, i) => `l${i}`)) }))
vi.mock('@/lib/leads/process', () => ({ processLeads: vi.fn() }))

import { saveLeads } from '@/lib/leads/intake'
import { processLeads } from '@/lib/leads/process'
import { GET, POST } from './route'

const TOKEN = 'a'.repeat(32)
const context = (kind = 'justdial', token = TOKEN) => ({ params: Promise.resolve({ kind, token }) })
const url = (query = '') => `http://localhost/api/lead-capture/justdial/${TOKEN}${query}`
const saved = () => vi.mocked(saveLeads).mock.calls.at(-1)?.[1]

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  s.source = { id: 's1', account_id: 'a1', kind: 'justdial' }
  s.error = null
})

it('stores an IndiaMART lead, then processes it', async () => {
  const body = JSON.stringify({ CODE: 200, RESPONSE: { UNIQUE_QUERY_ID: '9', SENDER_MOBILE: '+91-9876543210' } })
  const res = await POST(new Request(url(), { method: 'POST', body }), context('indiamart'))
  expect(res.status).toBe(200)
  expect(saved()).toMatchObject([{ externalId: '9', phone: '919876543210' }])
  expect(processLeads).toHaveBeenCalledWith(['l0'])
})

it('reads a JustDial lead from the address, a form or JSON', async () => {
  const fields = { leadid: 'JD1', mobile: '9876543210' }
  const query = new URLSearchParams(fields).toString()
  const responses = [
    await GET(new Request(url(`?${query}`)), context()),
    await POST(new Request(url(), { method: 'POST', body: query }), context()),
    await POST(new Request(url(), { method: 'POST', body: JSON.stringify(fields) }), context()),
  ]
  for (const res of responses) expect(await res.text()).toBe('RECEIVED')
  for (const [, leads] of vi.mocked(saveLeads).mock.calls) {
    expect(leads).toMatchObject([{ externalId: 'JD1', phone: '919876543210' }])
  }
  expect(saveLeads).toHaveBeenCalledTimes(3)
})

it('answers a connection test without storing anything', async () => {
  for (const body of ['', 'null', '{}']) {
    const res = await POST(new Request(url(), { method: 'POST', body }), context('indiamart'))
    expect(res.status).toBe(200)
    expect(saved()).toEqual([])
  }
  expect(processLeads).not.toHaveBeenCalled()
})

it('refuses a wrong link', async () => {
  expect((await GET(new Request(url()), context('other'))).status).toBe(404)
  expect((await GET(new Request(url()), context('justdial', 'short'))).status).toBe(404)
  s.source = null
  expect((await GET(new Request(url()), context())).status).toBe(404)
  expect(saveLeads).not.toHaveBeenCalled()
})

it('asks the site to send again when the lead could not be stored', async () => {
  vi.mocked(saveLeads).mockRejectedValueOnce(new Error('db down'))
  expect((await GET(new Request(url('?leadid=1')), context())).status).toBe(500)
  s.error = { message: 'db down' }
  expect((await GET(new Request(url('?leadid=1')), context())).status).toBe(500)
  expect(processLeads).not.toHaveBeenCalled()
})

it('stops reading an oversized body', async () => {
  let pulled = 0
  const body = new ReadableStream({
    pull(controller) {
      pulled += 1
      if (pulled > 1000) controller.close()
      else controller.enqueue(new Uint8Array(64 * 1024))
    },
  })
  const res = await POST(new Request(url(), { method: 'POST', body, duplex: 'half' } as RequestInit), context())
  expect(res.status).toBe(413)
  expect(pulled).toBeLessThan(20)
  expect(saveLeads).not.toHaveBeenCalled()
})
