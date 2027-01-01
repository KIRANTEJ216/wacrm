// Sends scheduled broadcasts from the minute-by-minute cron job. Each run
// works for a limited time and leaves the rest 'pending' for the next run.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { BroadcastError, deliverBroadcast, finalizeBroadcastStatus } from './broadcast-core'
import { DELIVERY_LOCK_STALE_MS } from './broadcast-delivery-lease'
import { claimBroadcastDelivery, planBroadcastResume, releaseBroadcastDelivery } from './broadcast-resume'

/** A greeting for the morning would only confuse people at night. */
export const MAX_LATE_MS = 6 * 60 * 60 * 1000
/** Well inside the cron route's 60 seconds. */
const RUN_MS = 40_000
const PARALLEL = 5

interface DueRow {
  id: string
  account_id: string
  status: 'scheduled' | 'sending'
  scheduled_at: string
}

export async function sendScheduledBroadcasts(
  now = new Date(),
  db: SupabaseClient = supabaseAdmin(),
): Promise<number> {
  const deadline = Date.now() + RUN_MS
  const stale = new Date(now.getTime() - DELIVERY_LOCK_STALE_MS).toISOString()
  const { data, error } = await db
    .from('broadcasts')
    .select('id, account_id, status, scheduled_at')
    .in('status', ['scheduled', 'sending'])
    .lte('scheduled_at', now.toISOString())
    // Skips one that another run is still sending.
    .or(`delivery_locked_at.is.null,delivery_locked_at.lt.${stale}`)
    .order('scheduled_at')
    .limit(20)
  if (error) throw new Error(error.message)

  let worked = 0
  for (const row of (data ?? []) as DueRow[]) {
    if (Date.now() >= deadline) break
    if (await sendOne(db, row, now, deadline)) worked++
  }
  return worked
}

async function sendOne(db: SupabaseClient, row: DueRow, now: Date, deadline: number): Promise<boolean> {
  if (!(await claimBroadcastDelivery(db, row.account_id, row.id))) return false
  try {
    const late = now.getTime() - new Date(row.scheduled_at).getTime() > MAX_LATE_MS
    if (row.status === 'scheduled') {
      // Only if it is still scheduled for a time that has come: someone may
      // have cancelled it or moved it since the list was read.
      const { data, error } = await db
        .from('broadcasts')
        .update({ status: late ? 'failed' : 'sending', updated_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'scheduled')
        .lte('scheduled_at', now.toISOString())
        .select('id')
      if (error) throw new Error(error.message)
      if (!data || data.length === 0 || late) return false
    }

    const { plan } = await planBroadcastResume(db, row.account_id, row.id, 'pending')
    const size = Math.ceil(plan.planned.length / PARALLEL)
    const parts = Array.from({ length: PARALLEL }, (_, i) => plan.planned.slice(i * size, (i + 1) * size))
    await Promise.all(parts.map((planned) => deliverBroadcast(db, { ...plan, planned }, deadline)))
    return true
  } catch (err) {
    if (err instanceof BroadcastError && err.code === 'nothing_to_resume') {
      await finalizeBroadcastStatus(db, row.id)
      return false
    }
    console.error(`[broadcast-schedule] sending ${row.id} failed:`, err)
    // The recipients stay pending, so the page offers to send them again.
    await db.from('broadcasts').update({ status: 'failed' }).eq('id', row.id)
    return false
  } finally {
    await releaseBroadcastDelivery(db, row.id)
  }
}
