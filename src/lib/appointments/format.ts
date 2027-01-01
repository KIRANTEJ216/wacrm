import { APP_FORMAT_LOCALE } from '@/lib/i18n/format-locale'

// How customers and the team see a time, always on the business's clock.

export const showDay = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat(APP_FORMAT_LOCALE, { weekday: 'short', day: 'numeric', month: 'short', timeZone }).format(at)

export const showTime = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat(APP_FORMAT_LOCALE, { hour: 'numeric', minute: '2-digit', timeZone })
    .format(at)
    // Some versions put a narrow space here, which old phones show as a box.
    .replace(/\u202f/g, ' ')
