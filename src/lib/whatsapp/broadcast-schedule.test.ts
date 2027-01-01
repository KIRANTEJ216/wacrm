import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('./broadcast-core', async (original) => ({
  BroadcastError: (await original<typeof import('./broadcast-core')>()).BroadcastError,
  deliverBroadcast: vi.fn(),
  finalizeBroadcastStatus: vi.fn(),
}))
vi.mock('./broadcast-resume', () => ({
  claimBroadcastDelivery: vi.fn(async () => true),
  planBroadcastResume: vi.fn(async () => ({
    plan: { planned: Array.from({ length: 7 }, (_, i) => ({ recipientRowId: String(i) })) },
  })),
  releaseBroadcastDelivery: vi.fn(),
}))

import { BroadcastError, deliverBroadcast, finalizeBroadcastStatus } from './broadcast-core'
import { claimBroadcastDelivery, planBroadcastResume, releaseBroadcastDelivery } from './broadcast-resume'
import { sendScheduledBroadcasts } from './broadcast-schedule'
import { parseScheduleTime } from './broadcast-schedule-time'

const NOW = new Date('2027-01-14T02:31:00Z')

/** `started` is what the scheduled → sending update returns. */
function fakeDb(row: Record<string, unknown>, started: unknown[] = [{ id: 'b1' }]) {
  const updates: Record<string, unknown>[] = []
  const db = {
    from: () => {
      const q: Record<string, unknown> = {}
      let updating = false
      for (const name of ['select', 'in', 'lte', 'or', 'order', 'eq']) q[name] = () => q
      q.limit = async () => ({ data: [row], error: null })
      q.update = (patch: Record<string, unknown>) => {
        updating = true
        updates.push(patch)
        return q
      }
      q.then = (done: (v: unknown) => void) => done({ data: updating ? started : [], error: null })
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, updates }
}

const row = (patch = {}) => ({
  id: 'b1',
  account_id: 'a1',
  status: 'scheduled',
  scheduled_at: '2027-01-14T02:30:00Z',
  ...patch,
})

beforeEach(() => vi.clearAllMocks())

describe('sendScheduledBroadcasts', () => {
  it('sends every recipient once, split into parallel parts', async () => {
    const { db, updates } = fakeDb(row())
    expect(await sendScheduledBroadcasts(NOW, db)).toBe(1)
    expect(updates[0]).toMatchObject({ status: 'sending' })
    const sent = vi
      .mocked(deliverBroadcast)
      .mock.calls.flatMap(([, plan]) => plan.planned.map((p) => p.recipientRowId))
    expect(sent.sort()).toEqual(['0', '1', '2', '3', '4', '5', '6'])
    expect(releaseBroadcastDelivery).toHaveBeenCalledOnce()
  })

  it('sends nothing when it was cancelled a moment ago, or another run has it', async () => {
    const cancelled = fakeDb(row(), [])
    expect(await sendScheduledBroadcasts(NOW, cancelled.db)).toBe(0)
    vi.mocked(claimBroadcastDelivery).mockResolvedValueOnce(false)
    expect(await sendScheduledBroadcasts(NOW, fakeDb(row()).db)).toBe(0)
    expect(deliverBroadcast).not.toHaveBeenCalled()
  })

  it('does not send a broadcast that is hours late', async () => {
    const { db, updates } = fakeDb(row({ scheduled_at: '2027-01-13T18:00:00Z' }))
    expect(await sendScheduledBroadcasts(NOW, db)).toBe(0)
    expect(updates[0]).toMatchObject({ status: 'failed' })
    expect(deliverBroadcast).not.toHaveBeenCalled()
  })

  it('carries on with one that is half sent, however long that takes', async () => {
    const { db, updates } = fakeDb(row({ status: 'sending', scheduled_at: '2027-01-13T18:00:00Z' }))
    expect(await sendScheduledBroadcasts(NOW, db)).toBe(1)
    expect(updates).toEqual([])
  })

  it('finishes one that has nobody left', async () => {
    vi.mocked(planBroadcastResume).mockRejectedValueOnce(new BroadcastError('nothing_to_resume', '', 400))
    await sendScheduledBroadcasts(NOW, fakeDb(row()).db)
    expect(finalizeBroadcastStatus).toHaveBeenCalledOnce()
  })
})

it('takes times from 5 minutes to 180 days ahead', () => {
  expect(parseScheduleTime('2027-01-14T02:40:00Z', NOW)).toBe('2027-01-14T02:40:00.000Z')
  expect(parseScheduleTime('2027-01-14T02:33:00Z', NOW)).toBeNull()
  expect(parseScheduleTime('2028-01-14T02:40:00Z', NOW)).toBeNull()
  expect(parseScheduleTime('', NOW)).toBeNull()
})
