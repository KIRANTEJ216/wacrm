const DAY_MS = 86_400_000

function wallClockAsUtc(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
}

/** `YYYY-MM-DD` + `HH:MM` on a wall clock in `timeZone` → the instant, or null if malformed. */
export function zonedToUtc(date: string, time: string, timeZone: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const t = /^([01]\d|2[0-3]):([0-5]\d)(?::\d{2})?$/.exec(time)
  if (!d || !t) return null
  const wall = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2])
  // Rejects overflow such as 2026-02-31.
  if (new Date(wall).toISOString().slice(0, 10) !== date) return null
  // Two passes settle the offset around a daylight-saving change.
  let instant = wall - (wallClockAsUtc(wall, timeZone) - wall)
  instant = wall - (wallClockAsUtc(instant, timeZone) - instant)
  return new Date(instant)
}

/** The calendar date (`YYYY-MM-DD`) in `timeZone`. */
export function localDate(now: Date, timeZone: string): string {
  return new Date(wallClockAsUtc(now.getTime(), timeZone)).toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

export function weekday(date: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  )
}
