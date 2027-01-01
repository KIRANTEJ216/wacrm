import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/follow-ups/dispatch', () => ({
  dispatchDueFollowUps: vi.fn(async () => ({ sent: 1, failed: 0 })),
  sendDueReports: vi.fn(async () => 1),
}))
vi.mock('@/lib/leads/process', () => ({ processUnfinishedLeads: vi.fn(async () => 3) }))
vi.mock('@/lib/whatsapp/broadcast-schedule', () => ({ sendScheduledBroadcasts: vi.fn(async () => 4) }))
vi.mock('@/lib/billing/payments', () => ({
  checkPendingPayments: vi.fn(async () => 5),
  sendPaymentReminders: vi.fn(async () => 6),
}))
vi.mock('@/lib/appointments/book', () => ({ sendAppointmentReminders: vi.fn(async () => 7) }))
const rpc = vi.hoisted(() => vi.fn(async () => ({ data: 2, error: null })))
vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))

import { dispatchDueFollowUps, sendDueReports } from '@/lib/follow-ups/dispatch'
import { GET } from './route'

const call = (secret?: string) =>
  GET(new Request('http://localhost/api/follow-ups/cron', { headers: secret ? { 'x-cron-secret': secret } : {} }))

beforeEach(() => {
  vi.stubEnv('AUTOMATION_CRON_SECRET', 'right')
})

it('needs the secret', async () => {
  expect((await call()).status).toBe(401)
  expect((await call('wrong')).status).toBe(401)
  vi.stubEnv('AUTOMATION_CRON_SECRET', '')
  expect((await call('right')).status).toBe(503)
  expect(dispatchDueFollowUps).not.toHaveBeenCalled()
})

it('runs every job', async () => {
  const res = await call('right')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({
    sent: 1,
    failed: 0,
    reports: 1,
    reminders: 2,
    leads: 3,
    broadcasts: 4,
    payments: 5,
    paymentReminders: 6,
    appointments: 7,
  })
})

it('still sends reports and reminders when messages fail', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(dispatchDueFollowUps).mockRejectedValueOnce(new Error('db down'))
  const res = await call('right')
  expect(res.status).toBe(500)
  expect(await res.json()).toMatchObject({ reports: 1, reminders: 2, leads: 3, broadcasts: 4 })
  expect(sendDueReports).toHaveBeenCalled()
})
