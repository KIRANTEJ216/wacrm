import { beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from './types'

const s = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
  settingsError: null as unknown,
  calls: [] as [string, string, unknown][],
  answer: '',
  config: { provider: 'openai', model: 'm' } as unknown,
}))

vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const result = () => ({ data: s.rows[table] ?? null, error: table === 'follow_up_settings' ? s.settingsError : null })
      const b: Record<string, unknown> = { then: (r: (v: unknown) => unknown) => r(result()), maybeSingle: async () => result() }
      for (const op of ['select', 'eq', 'in']) b[op] = () => b
      for (const op of ['upsert', 'update', 'delete']) {
        b[op] = (value: unknown) => {
          s.calls.push([table, op, value])
          return b
        }
      }
      return b
    },
    rpc: async (name: string, args: unknown) => {
      s.calls.push(['rpc', name, args])
      return { data: null, error: null }
    },
  }),
}))
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: vi.fn(async () => s.config) }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: vi.fn(async () => []) }))
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: vi.fn() }))
vi.mock('@/lib/ai/generate', () => ({ generateReply: vi.fn(async () => ({ text: s.answer, usage: null })) }))

import { generateReply } from '@/lib/ai/generate'
import { handleInboundForFollowUps } from './inbound'

const due = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
const receive = (text: string) =>
  handleInboundForFollowUps({
    accountId: 'a1', contactId: 'c1', conversationId: 'v1', text, receivedAt: '2026-12-26T09:00:00Z',
  })
const rpc = (name: string) => s.calls.find((c) => c[0] === 'rpc' && c[1] === name)?.[2]

beforeEach(() => {
  s.rows = { follow_up_settings: { account_id: 'a1', ...DEFAULT_SETTINGS, is_enabled: true }, contacts: { name: 'Ravi' } }
  s.settingsError = null
  s.calls = []
  s.config = { provider: 'openai', model: 'm' }
  s.answer = JSON.stringify({ promise: true, kind: 'payment', date: due, time: '11:00', topic: 'advance' })
})

it('does nothing while the feature is off, or before the migration', async () => {
  s.rows.follow_up_settings = { ...DEFAULT_SETTINGS }
  await receive('I will pay on Friday')
  s.settingsError = { message: 'relation does not exist' }
  await receive('I will pay on Friday')
  expect(s.calls).toEqual([])
  expect(generateReply).not.toHaveBeenCalled()
})

it('stops waiting messages, then lists the promise for approval', async () => {
  await receive('I will pay on Friday')
  expect(rpc('stop_follow_ups_on_reply')).toEqual({ p_contact: 'c1', p_reply_at: '2026-12-26T09:00:00Z' })
  expect(rpc('create_follow_up')).toMatchObject({
    p_account: 'a1', p_kind: 'payment', p_status: 'suggested', p_quote: 'I will pay on Friday',
    p_message: 'Hi Ravi, following up as promised about advance. Is now a good time?',
  })
})

it('schedules without approval only when the account chose that', async () => {
  Object.assign(s.rows.follow_up_settings as object, { auto_send: true })
  await receive('I will pay on Friday')
  expect(rpc('create_follow_up')).toMatchObject({ p_status: 'scheduled' })
})

it('STOP opts the lead out and cancels, with no AI call', async () => {
  await receive('STOP')
  expect(s.calls.map((c) => c.slice(0, 2))).toEqual([['follow_up_opt_outs', 'upsert'], ['follow_ups', 'update']])
  expect(generateReply).not.toHaveBeenCalled()
})

it('records STOP and START even while the feature is off', async () => {
  s.rows.follow_up_settings = { ...DEFAULT_SETTINGS }
  await receive('STOP')
  await receive('START')
  expect(s.calls.map((c) => c.slice(0, 2))).toEqual([
    ['follow_up_opt_outs', 'upsert'],
    ['follow_ups', 'update'],
    ['follow_up_opt_outs', 'delete'],
  ])
})

it('still stops on reply when AI is not set up', async () => {
  s.config = null
  await receive('I will pay on Friday')
  expect(rpc('stop_follow_ups_on_reply')).toBeDefined()
  expect(rpc('create_follow_up')).toBeUndefined()
})

it('never throws into the webhook', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(generateReply).mockRejectedValueOnce(new Error('provider down'))
  await expect(receive('I will pay on Friday')).resolves.toBeUndefined()
})
