import { describe, expect, it } from 'vitest'
import { freeSlots, openDays } from './slots'
import { DEFAULT_APPOINTMENT_SETTINGS, type AppointmentSettings } from './types'
import { parseAppointmentSettings } from './validate'

// 4 January 2027 is a Monday.
const MONDAY = '2027-01-04'
const rules = (over: Partial<AppointmentSettings> = {}): AppointmentSettings => ({
  ...DEFAULT_APPOINTMENT_SETTINGS,
  hours: { 1: [['10:00', '12:00']] },
  ...over,
})
const NOW = new Date('2027-01-01T06:00:00Z')
const at = (time: string) => new Date(`${MONDAY}T${time}:00+05:30`)
const booking = (from: string, to: string, id = 'b') => ({
  id,
  starts_at: at(from).toISOString(),
  ends_at: at(to).toISOString(),
})
const free = (r: AppointmentSettings, over: Partial<Parameters<typeof freeSlots>[1]> = {}) =>
  freeSlots(r, { date: MONDAY, duration: 30, booked: [], now: NOW, ...over }).map((d) =>
    d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }),
  )

describe('freeSlots', () => {
  it('offers only starts that finish before closing time', () => {
    expect(free(rules())).toEqual(['10:00', '10:30', '11:00', '11:30'])
    expect(free(rules(), { duration: 90 })).toEqual(['10:00', '10:30'])
  })

  it('leaves the break and closed days out', () => {
    const split = rules({ hours: { 1: [['10:00', '11:00'], ['14:00', '15:00']] } })
    expect(free(split)).toEqual(['10:00', '10:30', '14:00', '14:30'])
    expect(free(rules({ closed_dates: [MONDAY] }))).toEqual([])
    expect(free(rules(), { date: '2027-01-05' })).toEqual([])
  })

  it('hides taken times until the capacity is used up', () => {
    const booked = [booking('10:30', '11:15')]
    expect(free(rules(), { booked })).toEqual(['10:00', '11:30'])
    expect(free(rules({ slot_capacity: 2 }), { booked })).toHaveLength(4)
    expect(free(rules(), { booked, ignore: 'b' })).toHaveLength(4)
  })

  it('keeps the notice for customers, not for staff', () => {
    const now = at('10:05')
    expect(free(rules(), { now })).toEqual(['11:30'])
    expect(free(rules(), { now, byStaff: true })).toEqual(['10:30', '11:00', '11:30'])
  })

  it('stops at the last day customers may book', () => {
    expect(free(rules({ days_ahead: 2 }))).toEqual([])
    expect(free(rules({ days_ahead: 2 }), { byStaff: true })).toHaveLength(4)
  })
})

it('openDays lists only days with a free time', () => {
  const full = [booking('10:00', '12:00')]
  expect(openDays(rules(), { duration: 30, booked: full, now: NOW })).toEqual([{ date: '2027-01-11', free: 4 }])
})

describe('parseAppointmentSettings', () => {
  const form = {
    ...DEFAULT_APPOINTMENT_SETTINGS,
    is_enabled: true,
    services: [{ name: 'Haircut', duration_minutes: '30' }],
  }
  it('accepts the defaults with one service', () => {
    expect(parseAppointmentSettings(form)).toMatchObject({
      ok: true,
      value: { services: [{ id: null, name: 'Haircut', duration_minutes: 30, is_active: true }] },
    })
  })
  it.each([
    ['serviceNeeded', { services: [] }],
    ['serviceName', { services: [{ name: '', duration_minutes: 30 }] }],
    ['hoursNeeded', { hours: {} }],
    ['hoursInvalid', { hours: { 1: [['10:00', '09:00']] } }],
    ['hoursInvalid', { hours: { 1: [['10:00', '14:00'], ['13:00', '18:00']] } }],
    ['remindersInvalid', { reminder_hours: [0] }],
    ['closedInvalid', { closed_dates: ['soon'] }],
  ])('refuses %s', (error, over) => {
    expect(parseAppointmentSettings({ ...form, ...over })).toEqual({ ok: false, error })
  })
})
