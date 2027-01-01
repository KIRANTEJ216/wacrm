import { isUuid } from '@/lib/api/v1/pagination'
import { normalizeText, PAGE_SIZE } from '@/lib/catalog/menu'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { engineSendInteractiveButtons, engineSendInteractiveList, engineSendText } from '@/lib/flows/meta-send'
import { getT } from '@/lib/i18n/translate'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import { bookSlot, describe, loadAppointmentSettings, loadBooked, loadServices, notifyTeam } from './book'
import { showDay, showTime } from './format'
import { freeSlots, openDays } from './slots'
import type { Appointment, AppointmentService, AppointmentSettings } from './types'

// Booking in the chat: service, day, time, confirm. Every step is in the id
// of the button the customer taps, so there is no state to keep and an old
// message still works. Like the catalog it never throws, and returns whether
// it took the message so nothing else replies to it as well.

const t = getT('AppointmentBot')

/** Reserved, so a tap here is never mistaken for a Flow's button. */
const PREFIX = 'fla_appt:'
/** Longest message that can still be a request to book, such as "can I book an appointment for friday". */
const MAX_WORDS = 8

interface Recipient {
  accountId: string
  userId: string
  contactId: string
  conversationId: string
}

/** `move` is the booking being moved, or "" for a new one. */
type Step =
  | { step: 'services'; move: string }
  | { step: 'days'; service: string; page: number; move: string }
  | { step: 'times'; service: string; date: string; page: number; move: string }
  | { step: 'confirm'; service: string; at: Date; move: string }
  | { step: 'book'; service: string; at: Date; move: string }
  | { step: 'cancel'; id: string }
  | { step: 'cancelled'; id: string }
  | { step: 'keep' }

export const isAppointmentReplyId = (id: string | null | undefined): id is string => !!id && id.startsWith(PREFIX)

export function encodeStep(s: Step): string {
  switch (s.step) {
    case 'services':
      return `${PREFIX}services:${s.move}`
    case 'days':
      return `${PREFIX}days:${s.move}:${s.service}:${s.page}`
    case 'times':
      return `${PREFIX}times:${s.move}:${s.service}:${s.date}:${s.page}`
    case 'confirm':
    case 'book':
      return `${PREFIX}${s.step}:${s.move}:${s.service}:${s.at.getTime() / 60_000}`
    case 'cancel':
    case 'cancelled':
      return `${PREFIX}${s.step}:${s.id}`
    case 'keep':
      return `${PREFIX}keep`
  }
}

/** Anything unreadable starts over rather than leaving silence. */
export function decodeStep(replyId: string): Step {
  const [step, first = '', service = '', value = '', rawPage = '0'] = replyId.slice(PREFIX.length).split(':')
  const page = (raw: string) => (/^\d{1,3}$/.test(raw) ? Number(raw) : 0)
  const move = isUuid(first) ? first : ''
  if (step === 'keep') return { step }
  if ((step === 'cancel' || step === 'cancelled') && move) return { step, id: move }
  if (isUuid(service)) {
    if (step === 'days') return { step, service, page: page(value), move }
    if (step === 'times' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { step, service, date: value, page: page(rawPage), move }
    if ((step === 'confirm' || step === 'book') && /^\d{6,9}$/.test(value)) {
      return { step, service, at: new Date(Number(value) * 60_000), move }
    }
  }
  return { step: 'services', move }
}

/** Short messages that contain one of the words, so "I want to book an appointment" counts. */
export function asksToBook(keywords: string[], text: string): boolean {
  const message = normalizeText(text)
  if (!message || message.split(' ').length > MAX_WORDS) return false
  return keywords.some((k) => {
    const keyword = normalizeText(k)
    return keyword !== '' && ` ${message} `.includes(` ${keyword} `)
  })
}

type Reply = { kind: 'text'; body: string } | InteractiveMessagePayload
interface Row {
  id: string
  title: string
  description?: string
}

const text = (body: string): Reply => ({ kind: 'text', body })

function list(body: string, all: Row[], page: number, pageStep: (page: number) => Step, label: string): Reply {
  const last = Math.max(0, Math.ceil(all.length / PAGE_SIZE) - 1)
  const at = Math.min(page, last)
  const rows = all.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE)
  if (at < last) rows.push({ id: encodeStep(pageStep(at + 1)), title: t('later') })
  return { kind: 'list', body, button_label: label, sections: [{ rows }] }
}

/** A list row title holds 24 characters; the full name goes underneath. */
const rowTitle = (name: string) => (name.length <= 24 ? { title: name } : { title: `${name.slice(0, 23)}…`, description: name })

interface Context {
  to: Recipient
  settings: AppointmentSettings
  services: AppointmentService[]
  now: Date
}

async function upcoming(to: Recipient, now: Date): Promise<Appointment[]> {
  const { data, error } = await supabaseAdmin()
    .from('appointments')
    .select('*')
    .eq('account_id', to.accountId)
    .eq('contact_id', to.contactId)
    .eq('status', 'booked')
    .gt('starts_at', now.toISOString())
    .order('starts_at')
    .limit(5)
  if (error) throw new Error(error.message)
  return (data ?? []) as Appointment[]
}

function manage(ctx: Context, appointment: Pick<Appointment, 'id' | 'service_id'>, body: string, extra = false): Reply {
  const canMove = ctx.services.find((s) => s.id === appointment.service_id)
  return {
    kind: 'buttons',
    body,
    buttons: [
      ...(canMove
        ? [
            {
              id: encodeStep({ step: 'days', service: canMove.id, page: 0, move: appointment.id }),
              title: t('changeTime'),
            },
          ]
        : []),
      { id: encodeStep({ step: 'cancel', id: appointment.id }), title: t('cancelButton') },
      ...(extra ? [{ id: encodeStep({ step: 'services', move: '' }), title: t('bookAnother') }] : []),
    ],
  }
}

async function build(ctx: Context, step: Step, notice = ''): Promise<Reply> {
  const { to, settings, services, now } = ctx
  const db = supabaseAdmin()
  const say = (body: string) => (notice ? `${notice}\n\n${body}` : body)

  if (step.step === 'keep') return text(t('kept'))

  if (step.step === 'cancel' || step.step === 'cancelled') {
    const appointment = (await upcoming(to, now)).find((a) => a.id === step.id)
    if (!appointment) return text(t('alreadyGone'))
    const at = new Date(appointment.starts_at)
    const values = {
      service: appointment.service_name,
      date: showDay(at, settings.timezone),
      time: showTime(at, settings.timezone),
    }
    if (step.step === 'cancel') {
      return {
        kind: 'buttons',
        body: t('cancelAsk', values),
        buttons: [
          { id: encodeStep({ step: 'cancelled', id: step.id }), title: t('cancelYes') },
          { id: encodeStep({ step: 'keep' }), title: t('cancelNo') },
        ],
      }
    }
    const { error } = await db
      .from('appointments')
      .update({ status: 'cancelled', next_reminder_at: null, updated_at: now.toISOString() })
      .eq('id', step.id)
      .eq('status', 'booked')
    if (error) throw new Error(error.message)
    await notifyTeam(db, 'appointment_cancelled', to, describe(values.service, at, settings.timezone))
    return text(t('cancelDone', values))
  }

  if (step.step === 'services') {
    if (services.length === 1) return build(ctx, { step: 'days', service: services[0].id, page: 0, move: step.move }, notice)
    return {
      kind: 'list',
      body: say(settings.intro_message || t('chooseService')),
      button_label: t('services'),
      sections: [
        {
          rows: services.map((s) => ({
            id: encodeStep({ step: 'days', service: s.id, page: 0, move: step.move }),
            ...rowTitle(s.name),
          })),
        },
      ],
    }
  }

  const service = services.find((s) => s.id === step.service)
  if (!service) return build(ctx, { step: 'services', move: step.move }, t('serviceGone'))

  if (step.step === 'days') {
    const booked = await loadBooked(db, to.accountId, now, settings.days_ahead)
    const days = openDays(settings, { duration: service.duration_minutes, booked, now, ignore: step.move })
    if (days.length === 0) return text(say(t('fullyBooked', { service: service.name })))
    return list(
      say(t('chooseDay', { service: service.name })),
      days.map(({ date, free }) => ({
        id: encodeStep({ step: 'times', service: service.id, date, page: 0, move: step.move }),
        title: showDay(new Date(`${date}T12:00:00Z`), 'UTC'),
        description: t('freeTimes', { count: free }),
      })),
      step.page,
      (page) => ({ ...step, page }),
      t('days'),
    )
  }

  if (step.step === 'times') {
    const noon = new Date(`${step.date}T12:00:00Z`)
    const booked = await loadBooked(db, to.accountId, noon, 0)
    const slots = freeSlots(settings, {
      date: step.date,
      duration: service.duration_minutes,
      booked,
      now,
      ignore: step.move,
    })
    if (slots.length === 0) {
      return build(ctx, { step: 'days', service: service.id, page: 0, move: step.move }, notice || t('dayFull'))
    }
    return list(
      say(t('chooseTime', { service: service.name, date: showDay(noon, 'UTC') })),
      slots.map((at) => ({
        id: encodeStep({ step: 'confirm', service: service.id, at, move: step.move }),
        title: showTime(at, settings.timezone),
      })),
      step.page,
      (page) => ({ ...step, page }),
      t('times'),
    )
  }

  const values = {
    service: service.name,
    date: showDay(step.at, settings.timezone),
    time: showTime(step.at, settings.timezone),
  }
  if (step.step === 'confirm') {
    return {
      kind: 'buttons',
      body: t(step.move ? 'confirmMove' : 'confirmAsk', values),
      buttons: [
        { id: encodeStep({ ...step, step: 'book' }), title: t('confirmButton') },
        {
          id: encodeStep({ step: 'days', service: service.id, page: 0, move: step.move }),
          title: t('otherTime'),
        },
      ],
    }
  }

  const booking = await bookSlot(
    db,
    settings,
    { ...to, service, startsAt: step.at, source: 'chat', replaces: step.move || null },
    now,
  )
  if (booking.result === 'taken') {
    return build(ctx, { step: 'days', service: service.id, page: 0, move: step.move }, t('justTaken'))
  }
  if (booking.result === 'limit') return text(t('tooMany'))
  if (booking.result === 'gone') return text(t('alreadyGone'))
  if (!booking.repeat) {
    await notifyTeam(db, 'appointment_booked', to, describe(service.name, step.at, settings.timezone))
  }
  return manage(ctx, { id: booking.id, service_id: service.id }, t('booked', values))
}

async function send(to: Recipient, reply: Reply): Promise<void> {
  if (reply.kind === 'text') await engineSendText({ ...to, text: reply.body })
  else if (reply.kind === 'buttons') {
    await engineSendInteractiveButtons({ ...to, bodyText: reply.body, buttons: reply.buttons })
  } else {
    await engineSendInteractiveList({
      ...to,
      bodyText: reply.body,
      buttonLabel: reply.button_label,
      sections: reply.sections,
    })
  }
}

async function load(to: Recipient): Promise<Context | null> {
  const db = supabaseAdmin()
  const settings = await loadAppointmentSettings(db, to.accountId)
  if (!settings.is_enabled) return null
  const services = (await loadServices(db, to.accountId)).filter((s) => s.is_active)
  return services.length > 0 ? { to, settings, services, now: new Date() } : null
}

/** The customer tapped a button or row on one of our booking messages. */
export async function dispatchAppointmentTap(args: Recipient & { replyId: string | null }): Promise<boolean> {
  const { replyId, ...to } = args
  if (!isAppointmentReplyId(replyId)) return false
  try {
    const ctx = await load(to)
    if (!ctx) return false
    await send(to, await build(ctx, decodeStep(replyId)))
  } catch (err) {
    console.error('[appointments] tap failed:', err)
  }
  // Ours even when it failed: a second bot could only confuse the customer.
  return true
}

/**
 * The customer asked to book, and no Flow or waiting automation took it. Runs
 * even when a teammate owns the chat, because it only answers a request to
 * book. Stands down when an automation has already answered.
 */
export async function dispatchTextToAppointments(
  args: Recipient & { text: string; receivedAt: string },
): Promise<boolean> {
  const { text: message, receivedAt, ...to } = args
  try {
    const ctx = await load(to)
    if (!ctx || !asksToBook(ctx.settings.keywords, message)) return false
    const { data, error } = await supabaseAdmin()
      .from('messages')
      .select('id')
      .eq('conversation_id', to.conversationId)
      .eq('sender_type', 'bot')
      .gte('created_at', receivedAt)
      .limit(1)
    if (error) throw new Error(error.message)
    if (data && data.length > 0) return false

    const [next] = await upcoming(to, ctx.now)
    const at = next && new Date(next.starts_at)
    await send(
      to,
      next
        ? manage(
            ctx,
            next,
            t('existing', {
              service: next.service_name,
              date: showDay(at, ctx.settings.timezone),
              time: showTime(at, ctx.settings.timezone),
            }),
            true,
          )
        : await build(ctx, { step: 'services', move: '' }),
    )
    return true
  } catch (err) {
    console.error('[appointments] dispatch failed:', err)
    return false
  }
}
