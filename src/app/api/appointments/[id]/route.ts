import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadAppointmentSettings, tellCustomer } from '@/lib/appointments/book'
import { AppointmentError, appointmentErrorResponse } from '@/lib/appointments/error'
import type { Appointment } from '@/lib/appointments/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const STATUSES = ['completed', 'no_show', 'cancelled'] as const

/**
 * PATCH /api/appointments/[id] — agent+.
 * Body: { status: 'completed' | 'no_show' | 'cancelled', notify? }; notify tells the customer it is cancelled.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`appointments:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const status = STATUSES.find((s) => s === body.status)
    if (!status) throw new AppointmentError('invalid')
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('appointments')
      .update({ status, next_reminder_at: null, updated_at: new Date().toISOString() })
      .eq('id', (await params).id)
      .eq('account_id', accountId)
      .eq('status', 'booked')
      .select('*')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) throw new AppointmentError('changed', 409)

    let told = true
    if (status === 'cancelled' && body.notify === true) {
      const settings = await loadAppointmentSettings(db, accountId)
      told = await tellCustomer(db, data as Appointment, settings, 'cancelled').then(
        (result) => result === 'sent',
        (err) => {
          console.error('[appointments] cancellation message failed:', err)
          return false
        },
      )
    }
    return NextResponse.json({ told })
  } catch (err) {
    return appointmentErrorResponse(err)
  }
}
