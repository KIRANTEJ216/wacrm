import { describe, expect, it } from 'vitest'
import { addDays, localDate, weekday, zonedToUtc } from './time'

describe('zonedToUtc', () => {
  it('reads the time on the account clock', () => {
    expect(zonedToUtc('2026-12-28', '10:00', 'Asia/Kolkata')?.toISOString()).toBe('2026-12-28T04:30:00.000Z')
  })
  it('follows daylight saving', () => {
    expect(zonedToUtc('2026-01-15', '09:00', 'America/New_York')?.toISOString()).toBe('2026-01-15T14:00:00.000Z')
    expect(zonedToUtc('2026-07-15', '09:00', 'America/New_York')?.toISOString()).toBe('2026-07-15T13:00:00.000Z')
    expect(zonedToUtc('2026-03-08', '09:00', 'America/New_York')?.toISOString()).toBe('2026-03-08T13:00:00.000Z')
  })
  it.each([['2026-02-31', '10:00'], ['28/12/2026', '10:00'], ['2026-12-28', '25:00'], ['2026-12-28', '10am']])(
    'rejects %s %s',
    (date, time) => expect(zonedToUtc(date, time, 'UTC')).toBeNull(),
  )
})

it('uses the local calendar date near midnight', () => {
  expect(localDate(new Date('2026-12-26T19:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-27')
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(weekday('2026-12-26')).toBe('Saturday')
})
