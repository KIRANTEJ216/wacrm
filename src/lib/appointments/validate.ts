import { isUuid } from '@/lib/api/v1/pagination'
import { isValidTimeZone } from '@/lib/automations/time-of-day'
import { APPOINTMENT_LIMITS as MAX, type AppointmentService, type AppointmentSettings, type Hours } from './types'

/** Error codes are keys under `Appointments.errors` in the message files. */
class Invalid extends Error {}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

function int(value: unknown, min: number, max: number, error: string): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new Invalid(error)
  return n
}

function parseHours(value: unknown): Hours {
  if (!value || typeof value !== 'object') throw new Invalid('hoursInvalid')
  const hours: Hours = {}
  for (const day of ['0', '1', '2', '3', '4', '5', '6']) {
    const ranges = (value as Record<string, unknown>)[day]
    if (!Array.isArray(ranges) || ranges.length === 0) continue
    if (ranges.length > 2) throw new Invalid('hoursInvalid')
    let previous = ''
    hours[day] = ranges.map((range) => {
      const [from, to] = Array.isArray(range) ? range.map(clean) : []
      if (!TIME.test(from ?? '') || !TIME.test(to ?? '') || from >= to || from < previous) {
        throw new Invalid('hoursInvalid')
      }
      previous = to
      return [from, to]
    })
  }
  return hours
}

export type NewService = Omit<AppointmentService, 'id'> & { id: string | null }

export function parseAppointmentSettings(
  body: unknown,
): { ok: true; value: { settings: AppointmentSettings; services: NewService[] } } | { ok: false; error: string } {
  try {
    const b = (body ?? {}) as Record<string, unknown>
    if (!isValidTimeZone(b.timezone)) throw new Invalid('invalid')
    const closed = Array.isArray(b.closed_dates) ? b.closed_dates.map(clean) : []
    const badDate = (d: string) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))
    if (closed.length > MAX.closedDates || closed.some(badDate)) throw new Invalid('closedInvalid')
    const keywords = [...new Set((Array.isArray(b.keywords) ? b.keywords : []).map(clean).filter(Boolean))]
    if (keywords.length > MAX.keywords || keywords.some((k) => k.length > MAX.keyword)) {
      throw new Invalid('keywordsInvalid')
    }
    const intro = clean(b.intro_message)
    if (intro.length > MAX.intro) throw new Invalid('introTooLong')
    const reminders = [
      ...new Set(
        (Array.isArray(b.reminder_hours) ? b.reminder_hours : []).map((h) =>
          int(h, 1, MAX.reminderHours, 'remindersInvalid'),
        ),
      ),
    ]
    if (reminders.length > MAX.reminders) throw new Invalid('remindersInvalid')

    const rows = Array.isArray(b.services) ? (b.services as Record<string, unknown>[]) : []
    const services = rows.map((s) => {
      const name = clean(s?.name)
      if (!name || name.length > MAX.serviceName) throw new Invalid('serviceName')
      return {
        id: typeof s.id === 'string' && isUuid(s.id) ? s.id : null,
        name,
        duration_minutes: int(s.duration_minutes, 5, 480, 'serviceDuration'),
        is_active: s.is_active !== false,
      }
    })
    if (services.length > MAX.services) throw new Invalid('serviceCount')
    const hours = parseHours(b.hours)
    const enabled = b.is_enabled === true
    if (enabled && !services.some((s) => s.is_active)) throw new Invalid('serviceNeeded')
    if (enabled && Object.keys(hours).length === 0) throw new Invalid('hoursNeeded')

    return {
      ok: true,
      value: {
        services,
        settings: {
          is_enabled: enabled,
          timezone: b.timezone,
          hours,
          closed_dates: [...new Set(closed)].sort(),
          slot_minutes: int(b.slot_minutes, 5, 480, 'invalid'),
          slot_capacity: int(b.slot_capacity, 1, MAX.capacity, 'capacityInvalid'),
          min_notice_minutes: int(b.min_notice_minutes, 0, MAX.noticeHours * 60, 'noticeInvalid'),
          days_ahead: int(b.days_ahead, 1, MAX.daysAhead, 'daysInvalid'),
          keywords,
          intro_message: intro || null,
          reminders_enabled: b.reminders_enabled !== false,
          reminder_hours: reminders.sort((x, y) => y - x),
          template_name: clean(b.template_name) || null,
          template_language: clean(b.template_language) || null,
        },
      },
    }
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: err.message }
    throw err
  }
}
