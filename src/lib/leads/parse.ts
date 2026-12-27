import { createHash } from 'node:crypto'
import { zonedToUtc } from '@/lib/follow-ups/time'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import type { LeadKind, ParsedLead } from './types'

type Fields = Record<string, unknown>

/** Both sites send Indian local time without saying so. */
const SITE_TIME_ZONE = 'Asia/Kolkata'
const MAX_PAYLOAD_VALUE = 2000
const MAX_PAYLOAD_KEYS = 60
/** Placeholder the site uses when it doesn't know the buyer's name. */
const NO_NAME = /^(indiamart buyer|buyer|user|na|n\/a|null)$/i

function clean(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const text = String(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/[^\P{Cc}\n]/gu, '')
    .trim()
  return text ? Array.from(text).slice(0, max).join('') : null
}

/**
 * Digits with country code. A bare 10-digit Indian mobile gets 91; any other
 * number without a country code is refused, because guessing would message a
 * stranger.
 */
export function leadPhone(...candidates: unknown[]): string | null {
  for (const raw of candidates) {
    if (typeof raw !== 'string' && typeof raw !== 'number') continue
    const text = String(raw).trim()
    const compact = text.replace(/[\s().-]/g, '')
    const indian = /^(?:\+?91|0)?0?([6-9]\d{9})$/.exec(compact)
    if (indian) return `91${indian[1]}`
    if (compact.startsWith('+91')) continue
    const international = parseInternationalPhone(text)
    if (international) return international
  }
  return null
}

function siteTime(date: unknown, time: unknown, now: Date): Date {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(String(date ?? '').trim())?.[1]
  const clock = /^(\d{2}:\d{2})/.exec(String(time ?? '').trim())?.[1]
  const parsed = day ? zonedToUtc(day, clock ?? '00:00', SITE_TIME_ZONE) : null
  // An unreadable or future time must not make a new lead look old or odd.
  return parsed && parsed <= now ? parsed : now
}

function payloadOf(fields: Fields): Fields {
  return Object.fromEntries(
    Object.entries(fields)
      .slice(0, MAX_PAYLOAD_KEYS)
      .map(([key, value]) => {
        const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
        return [key.slice(0, 100), text.replace(/\u0000/g, '').slice(0, MAX_PAYLOAD_VALUE)]
      }),
  )
}

/** Same details, same id, so a repeat without a lead number is still caught. */
function fingerprint(fields: Fields): string {
  const sorted = Object.keys(fields).sort().map((k) => [k, fields[k]])
  return `sha-${createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 32)}`
}

function parseIndiamartLead(f: Fields, now: Date): ParsedLead | null {
  const externalId = clean(f.UNIQUE_QUERY_ID, 100)
  // Abroad, a number without its country code could belong to an Indian.
  const abroad = !/^(IN)?$/i.test(String(f.SENDER_COUNTRY_ISO ?? '').trim())
  const phone = leadPhone(
    ...[f.SENDER_MOBILE, f.SENDER_MOBILE_ALT].filter((n) => !abroad || String(n ?? '').trim().startsWith('+')),
  )
  const email = clean(f.SENDER_EMAIL, 200) ?? clean(f.SENDER_EMAIL_ALT, 200)
  if (!externalId && !phone && !email) return null
  const name = clean(f.SENDER_NAME, 100)
  const [date, time] = String(f.QUERY_TIME ?? '').trim().split(/[ T]/)
  return {
    externalId: externalId ?? fingerprint(f),
    leadType: clean(f.QUERY_TYPE, 20)?.toUpperCase() ?? null,
    name: name && !NO_NAME.test(name) ? name : null,
    phone,
    email,
    company: clean(f.SENDER_COMPANY, 200),
    city: clean(f.SENDER_CITY, 100),
    product:
      clean(f.QUERY_PRODUCT_NAME, 200) ?? clean(f.QUERY_MCAT_NAME, 200) ?? clean(f.SUBJECT, 200),
    message: clean(f.QUERY_MESSAGE, 4000),
    doNotDisturb: false,
    enquiredAt: siteTime(date, time, now),
    payload: payloadOf(f),
  }
}

/** JustDial publishes no format, so any set flag is taken as "do not call". */
function flagged(raw: unknown): boolean {
  const text = String(raw ?? '').trim().toLowerCase()
  return text !== '' && !['0', 'n', 'no', 'false', 'null'].includes(text)
}

function parseJustdialLead(fields: Fields, now: Date): ParsedLead | null {
  const f = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k.toLowerCase(), v]))
  const externalId = clean(f.leadid, 100)
  const phone = leadPhone(f.mobile, f.phone)
  const email = clean(f.email, 200)
  if (!externalId && !phone && !email) return null
  const name = clean(f.name, 100)
  const city = [clean(f.area, 100), clean(f.city, 100)].filter(Boolean).join(', ')
  return {
    externalId: externalId ?? fingerprint(f),
    leadType: clean(f.leadtype, 20),
    name: name && !NO_NAME.test(name) ? name : null,
    phone,
    email,
    company: clean(f.company, 200),
    city: city || null,
    product: clean(f.category, 200),
    message: null,
    doNotDisturb: flagged(f.dncmobile) || flagged(f.dncphone),
    enquiredAt: siteTime(f.date, f.time, now),
    payload: payloadOf(f),
  }
}

const isFields = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)

/** Every lead in a request. Empty for a connection test or anything unreadable. */
export function parseLeads(kind: LeadKind, body: unknown, now = new Date()): ParsedLead[] {
  if (!isFields(body)) return []
  if (kind === 'justdial') {
    const lead = parseJustdialLead(body, now)
    return lead ? [lead] : []
  }
  const response = body.RESPONSE ?? body
  return (Array.isArray(response) ? response : [response])
    .filter(isFields)
    .flatMap((fields) => parseIndiamartLead(fields, now) ?? [])
}
