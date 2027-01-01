import { addDays, localDate, zonedToUtc } from '@/lib/follow-ups/time'
import type { Appointment, AppointmentSettings } from './types'

type Rules = Pick<
  AppointmentSettings,
  'timezone' | 'hours' | 'closed_dates' | 'slot_minutes' | 'slot_capacity' | 'min_notice_minutes' | 'days_ahead'
>
export type Booked = Pick<Appointment, 'id' | 'starts_at' | 'ends_at'>

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Start times still free on one calendar day. book_appointment checks the capacity once more. */
export function freeSlots(
  rules: Rules,
  args: {
    date: string
    duration: number
    booked: Booked[]
    now: Date
    /** Staff may book at short notice. */
    byStaff?: boolean
    /** The booking being moved, which frees its own place. */
    ignore?: string | null
  },
): Date[] {
  const { date, duration, now } = args
  const today = localDate(now, rules.timezone)
  const last = addDays(today, args.byStaff ? 365 : rules.days_ahead)
  if (date < today || date > last || rules.closed_dates.includes(date)) return []

  const earliest = now.getTime() + (args.byStaff ? 0 : rules.min_notice_minutes * 60_000)
  const busy = args.booked
    .filter((b) => b.id !== args.ignore)
    .map((b) => [Date.parse(b.starts_at), Date.parse(b.ends_at)])
  const slots: Date[] = []
  for (const [from, to] of rules.hours[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? []) {
    for (let at = toMinutes(from); at + duration <= toMinutes(to); at += rules.slot_minutes) {
      const start = zonedToUtc(date, toTime(at), rules.timezone)
      if (!start || start.getTime() < earliest) continue
      const end = start.getTime() + duration * 60_000
      const taken = busy.filter(([s, e]) => s < end && e > start.getTime()).length
      if (taken < rules.slot_capacity) slots.push(start)
    }
  }
  return slots
}

/** The days a customer can pick from, each with at least one free time. */
export function openDays(
  rules: Rules,
  args: { duration: number; booked: Booked[]; now: Date; ignore?: string | null },
): { date: string; free: number }[] {
  const today = localDate(args.now, rules.timezone)
  return Array.from({ length: rules.days_ahead + 1 }, (_, i) => addDays(today, i))
    .map((date) => ({ date, free: freeSlots(rules, { ...args, date }).length }))
    .filter((day) => day.free > 0)
}
