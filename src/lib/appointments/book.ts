import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { localDate } from '@/lib/follow-ups/time'
import { sendCustomerMessage } from '@/lib/whatsapp/customer-message'
import { showDay, showTime } from './format'
import { freeSlots, type Booked } from './slots'
import {
  DEFAULT_APPOINTMENT_SETTINGS,
  type Appointment,
  type AppointmentService,
  type AppointmentSettings,
} from './types'

const t = getT('AppointmentBot')

export async function loadAppointmentSettings(db: SupabaseClient, accountId: string): Promise<AppointmentSettings> {
  const { data, error } = await db.from('appointment_settings').select('*').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AppointmentSettings | null) ?? DEFAULT_APPOINTMENT_SETTINGS
}

export async function loadServices(db: SupabaseClient, accountId: string): Promise<AppointmentService[]> {
  const { data, error } = await db
    .from('appointment_services')
    .select('id, name, duration_minutes, is_active')
    .eq('account_id', accountId)
    .order('position')
  if (error) throw new Error(error.message)
  return (data ?? []) as AppointmentService[]
}

const DAY_MS = 86_400_000

/** Live bookings that touch the days from `from` on, with a day to spare for the time zone. */
export async function loadBooked(db: SupabaseClient, accountId: string, from: Date, days: number): Promise<Booked[]> {
  const { data, error } = await db
    .from('appointments')
    .select('id, starts_at, ends_at')
    .eq('account_id', accountId)
    .eq('status', 'booked')
    .gte('ends_at', new Date(from.getTime() - DAY_MS).toISOString())
    .lte('starts_at', new Date(from.getTime() + (days + 2) * DAY_MS).toISOString())
    .limit(5000)
  if (error) throw new Error(error.message)
  return (data ?? []) as Booked[]
}

export interface Booking {
  accountId: string
  contactId: string
  conversationId: string
  service: AppointmentService
  startsAt: Date
  source: 'chat' | 'staff'
  userId?: string
  notes?: string | null
  replaces?: string | null
}

export type BookingResult =
  | { result: 'booked'; id: string; repeat: boolean }
  /** Somebody was faster, or the time is no longer offered. */
  | { result: 'taken' }
  | { result: 'limit' }
  /** The service, or the booking being moved, doesn't exist any more. */
  | { result: 'gone' }

export async function bookSlot(
  db: SupabaseClient,
  settings: AppointmentSettings,
  booking: Booking,
  now: Date,
): Promise<BookingResult> {
  const { startsAt, service, source, replaces } = booking
  const { data, error } = await db
    .from('appointments')
    .select('id')
    .eq('account_id', booking.accountId)
    .eq('contact_id', booking.contactId)
    .eq('service_id', service.id)
    .eq('starts_at', startsAt.toISOString())
    .eq('status', 'booked')
    .maybeSingle()
  if (error) throw new Error(error.message)
  // A tap that arrives twice must not be told "taken" because of itself.
  if (data) return { result: 'booked', id: data.id, repeat: true }

  const free = freeSlots(settings, {
    date: localDate(startsAt, settings.timezone),
    duration: service.duration_minutes,
    booked: await loadBooked(db, booking.accountId, startsAt, 0),
    now,
    byStaff: source === 'staff',
    ignore: replaces,
  })
  if (!free.some((slot) => slot.getTime() === startsAt.getTime())) return { result: 'taken' }

  const saved = await db.rpc('book_appointment', {
    p_account: booking.accountId,
    p_contact: booking.contactId,
    p_conversation: booking.conversationId,
    p_service: service.id,
    p_starts_at: startsAt.toISOString(),
    p_source: source,
    p_user: booking.userId ?? null,
    p_notes: booking.notes ?? null,
    p_replaces: replaces ?? null,
  })
  if (saved.error) throw new Error(saved.error.message)
  return saved.data as BookingResult
}

export const describe = (service: string, at: Date, timeZone: string) =>
  `${service}, ${showDay(at, timeZone)}, ${showTime(at, timeZone)}`

export async function notifyTeam(
  db: SupabaseClient,
  type: 'appointment_booked' | 'appointment_cancelled',
  to: { accountId: string; contactId: string; conversationId: string },
  detail: string,
): Promise<void> {
  const { error } = await db.rpc('notify_chat_team', {
    p_account: to.accountId,
    p_type: type,
    p_contact: to.contactId,
    p_conversation: to.conversationId,
    p_title: type === 'appointment_booked' ? 'Appointment booked' : 'Appointment cancelled',
    p_body: detail,
  })
  if (error) console.error('[appointments] notification failed:', error.message)
}

/** 'no_template' when the chat is closed and no usable template is chosen. */
export async function tellCustomer(
  db: SupabaseClient,
  appointment: Pick<Appointment, 'account_id' | 'contact_id' | 'conversation_id' | 'service_name' | 'starts_at'>,
  settings: AppointmentSettings,
  kind: 'confirmed' | 'reminder' | 'cancelled',
): Promise<'sent' | 'no_template'> {
  const { account_id, contact_id, conversation_id, service_name } = appointment
  if (!contact_id || !conversation_id) return 'no_template'
  const { data: contact } = await db.from('contacts').select('name').eq('id', contact_id).maybeSingle()
  const at = new Date(appointment.starts_at)
  const values = {
    name: contact?.name || t('customer'),
    service: service_name,
    date: showDay(at, settings.timezone),
    time: showTime(at, settings.timezone),
  }
  const change =
    settings.is_enabled && settings.keywords[0] && kind !== 'cancelled'
      ? `\n${t('changeHint', { keyword: settings.keywords[0] })}`
      : ''
  return sendCustomerMessage({
    accountId: account_id,
    contactId: contact_id,
    conversationId: conversation_id,
    text: t(kind, values) + change,
    template: {
      // The template says "your appointment is on…", which is wrong for a cancelled one.
      name: kind === 'cancelled' ? null : settings.template_name,
      language: settings.template_language,
      values: [values.name, values.service, values.date, values.time],
    },
  })
}

/** Cron: reminds customers of appointments coming up. */
export async function sendAppointmentReminders(): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('claim_appointment_reminders')
  if (error) throw new Error(error.message)
  let sent = 0
  for (const appointment of (data ?? []) as Appointment[]) {
    let problem: string | null = null
    try {
      const settings = await loadAppointmentSettings(db, appointment.account_id)
      const result = await tellCustomer(db, appointment, settings, 'reminder')
      if (result === 'sent') sent++
      else problem = getT('Appointments.errors')('windowClosed')
    } catch (err) {
      problem = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    }
    if (problem !== appointment.last_error) {
      await db.from('appointments').update({ last_error: problem }).eq('id', appointment.id)
    }
  }
  return sent
}
