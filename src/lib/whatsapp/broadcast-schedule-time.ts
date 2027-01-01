/** Shortest notice, so all recipients are saved before the sending starts. */
export const MIN_NOTICE_MS = 5 * 60 * 1000
export const MAX_DAYS_AHEAD = 180

/** The chosen moment as an ISO string, or null when it is too soon or too far. */
export function parseScheduleTime(value: string, now = new Date()): string | null {
  const at = new Date(value)
  const wait = at.getTime() - now.getTime()
  return wait >= MIN_NOTICE_MS && wait <= MAX_DAYS_AHEAD * 86_400_000 ? at.toISOString() : null
}
