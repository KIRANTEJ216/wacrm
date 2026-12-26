import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from './types'

const s = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
  writes: [] as [string, string, Record<string, unknown>][],
  claimed: [] as unknown[],
  insertError: null as unknown,
  template: null as unknown,
}))

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      let error: unknown = null
      const result = () => ({ data: s.rows[table] ?? null, error })
      const b: Record<string, unknown> = {
        then: (r: (v: unknown) => unknown) => r(result()),
        single: async () => result(),
        maybeSingle: async () => result(),
        insert: (v: Record<string, unknown>) => {
          s.writes.push([table, 'insert', v])
          error = s.insertError
          return b
        },
        update: (v: Record<string, unknown>) => {
          s.writes.push([table, 'update', v])
          return b
        },
      }
      for (const op of ['select', 'eq', 'match']) b[op] = () => b
      return b
    },
    rpc: async (name: string) => ({
      data: name === 'claim_due_follow_ups' ? s.claimed : { waiting: 3, missed: 2, atRisk: [{ currency: 'INR', value: 500 }] },
      error: null,
    }),
  }),
}))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendText: vi.fn(), engineSendTemplate: vi.fn() }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v }))
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendTemplateMessage: vi.fn() }))
vi.mock('@/lib/whatsapp/template-body', () => ({
  resolveTemplateRow: vi.fn(async () => ({ row: s.template, language: 'en' })),
}))

import { engineSendTemplate, engineSendText } from '@/lib/automations/meta-send'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { canSendFreeText, dispatchDueFollowUps, isReportDue, sendDueReports } from './dispatch'

const HOUR = 3_600_000
const settings = { account_id: 'a1', ...DEFAULT_SETTINGS, is_enabled: true }
const inboundHoursAgo = (h: number) => {
  s.rows.conversations = { last_inbound_at: new Date(Date.now() - h * HOUR).toISOString() }
}

beforeEach(() => {
  s.writes = []
  s.insertError = null
  s.template = { body_text: 'Hi {{1}}' }
  s.claimed = [{ id: 'f1', account_id: 'a1', contact_id: 'c1', conversation_id: 'v1', message_text: 'Hello', topic: 'quote' }]
  s.rows = { follow_up_settings: settings, contacts: { name: 'Ravi' }, whatsapp_config: { user_id: 'u1' } }
  inboundHoursAgo(2)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('dispatchDueFollowUps', () => {
  it('sends the written message inside 24 hours', async () => {
    expect(await dispatchDueFollowUps()).toEqual({ sent: 1, failed: 0 })
    expect(engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello', accountId: 'a1' }))
    expect(s.writes[0][2]).toMatchObject({ status: 'sent' })
  })
  it('sends the approved template after 24 hours, with only the variables it has', async () => {
    inboundHoursAgo(30)
    s.rows.follow_up_settings = { ...settings, template_name: 'follow_up' }
    expect(await dispatchDueFollowUps()).toEqual({ sent: 1, failed: 0 })
    expect(engineSendText).not.toHaveBeenCalled()
    expect(engineSendTemplate).toHaveBeenCalledWith(expect.objectContaining({ templateName: 'follow_up', params: ['Ravi'] }))
  })
  it('hands over to a person when no template is chosen', async () => {
    inboundHoursAgo(30)
    expect(await dispatchDueFollowUps()).toEqual({ sent: 0, failed: 1 })
    expect(s.writes[0][2]).toMatchObject({ status: 'failed', reason: 'no_template' })
  })
  it('records a refused message and carries on with the next one', async () => {
    s.claimed = [s.claimed[0], { ...(s.claimed[0] as object), id: 'f2' }]
    vi.mocked(engineSendText).mockRejectedValueOnce(new Error('blocked by Meta'))
    expect(await dispatchDueFollowUps()).toEqual({ sent: 1, failed: 1 })
    expect(s.writes[0][2]).toMatchObject({ status: 'failed', reason: 'send_failed', error: 'blocked by Meta' })
  })
})

describe('sendDueReports', () => {
  // 20:00 in India, after the 19:00 report time.
  const evening = new Date('2026-12-26T14:30:00Z')
  beforeEach(() => {
    s.rows = {
      follow_up_settings: [{ ...settings, report_enabled: true, report_phone: '+919876543210', report_template_name: 'report' }],
      whatsapp_config: { phone_number_id: 'p1', access_token: 't' },
      accounts: { default_currency: 'INR' },
    }
  })
  it('sends the three numbers once the time has passed', async () => {
    expect(await sendDueReports(evening)).toBe(1)
    const { to, params } = vi.mocked(sendTemplateMessage).mock.calls[0][0]
    expect(to).toBe('+919876543210')
    expect(params).toEqual(['3', '2', expect.stringContaining('500')])
    expect(s.writes[0]).toEqual(['follow_up_reports', 'insert', { account_id: 'a1', report_date: '2026-12-26' }])
  })
  it('sends nothing early, twice, or when another runner took it', async () => {
    expect(await sendDueReports(new Date('2026-12-26T09:00:00Z'))).toBe(0)
    s.insertError = { code: '23505' }
    expect(await sendDueReports(evening)).toBe(0)
    s.insertError = null
    s.rows.follow_up_reports = { status: 'sent' }
    expect(await sendDueReports(evening)).toBe(0)
    expect(sendTemplateMessage).not.toHaveBeenCalled()
  })
  it('records why a report failed', async () => {
    s.template = null
    expect(await sendDueReports(evening)).toBe(0)
    expect(s.writes.at(-1)?.[2]).toMatchObject({ status: 'failed', error: 'The report template was not found.' })
  })
})

it('leaves five minutes of the 24-hour window unused', () => {
  const now = new Date('2026-12-26T12:00:00Z')
  expect(canSendFreeText('2026-12-25T12:06:00Z', now)).toBe(true)
  expect(canSendFreeText('2026-12-25T12:04:00Z', now)).toBe(false)
  expect(canSendFreeText(null, now)).toBe(false)
})

it('reads the report time on the account clock', () => {
  const at = { report_time: '19:00:00', timezone: 'Asia/Kolkata' }
  expect(isReportDue(at, new Date('2026-12-26T13:29:00Z'))).toBe(false)
  expect(isReportDue(at, new Date('2026-12-26T13:30:00Z'))).toBe(true)
})
