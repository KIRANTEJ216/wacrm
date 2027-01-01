import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { bookSlot, loadAppointmentSettings, loadServices, tellCustomer } from '@/lib/appointments/book'
import { AppointmentError, appointmentErrorResponse } from '@/lib/appointments/error'
import { APPOINTMENT_LIMITS } from '@/lib/appointments/types'
import { conversationOf } from '@/lib/billing/documents'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/**
 * POST /api/appointments — agent+.
 * Body: { contact_id, service_id, starts_at, notes?, notify?, replaces? }.
 * `told` is false when the customer should have been told but was not.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`appointments:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const contactId = typeof body.contact_id === 'string' && isUuid(body.contact_id) ? body.contact_id : null
    const startsAt = new Date(typeof body.starts_at === 'string' ? body.starts_at : '')
    const replaces = typeof body.replaces === 'string' && isUuid(body.replaces) ? body.replaces : null
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    if (!contactId) throw new AppointmentError('contactRequired')
    if (Number.isNaN(startsAt.getTime()) || notes.length > APPOINTMENT_LIMITS.notes) throw new AppointmentError('invalid')

    const db = supabaseAdmin()
    const { data: contact, error } = await db
      .from('contacts')
      .select('id')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!contact) throw new AppointmentError('contactRequired')
    const service = (await loadServices(db, accountId)).find((s) => s.id === body.service_id && s.is_active)
    if (!service) throw new AppointmentError('serviceGone')

    const settings = await loadAppointmentSettings(db, accountId)
    const conversationId = await conversationOf(db, accountId, contactId)
    const booking = await bookSlot(
      db,
      settings,
      { accountId, contactId, conversationId, service, startsAt, source: 'staff', userId, notes: notes || null, replaces },
      new Date(),
    )
    if (booking.result !== 'booked') {
      throw new AppointmentError(booking.result === 'taken' ? 'taken' : 'changed', 409)
    }

    let told = true
    if (body.notify === true && !booking.repeat) {
      const appointment = {
        account_id: accountId,
        contact_id: contactId,
        conversation_id: conversationId,
        service_name: service.name,
        starts_at: startsAt.toISOString(),
      }
      told = await tellCustomer(db, appointment, settings, 'confirmed').then(
        (result) => result === 'sent',
        (err) => {
          console.error('[appointments] confirmation failed:', err)
          return false
        },
      )
    }
    return NextResponse.json({ id: booking.id, told }, { status: 201 })
  } catch (err) {
    return appointmentErrorResponse(err)
  }
}
