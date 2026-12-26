import { describe, expect, it } from 'vitest'
import type { MessageTemplate } from '@/types'
import { DEFAULT_SETTINGS } from './types'
import { parseDueAt, parseNewFollowUp, parseSettings, templateFits } from './validate'

const now = new Date('2026-12-26T09:00:00Z')

describe('parseDueAt', () => {
  it('turns a past time into now', () => expect(parseDueAt('2026-01-01T00:00:00Z', now)).toEqual(now))
  it.each([null, 'soon', '2028-01-01T00:00:00Z'])('rejects %s', (raw) => expect(parseDueAt(raw, now)).toBeNull())
})

describe('parseNewFollowUp', () => {
  const body = { contact_id: 'c1', message_text: ' Hello ', due_at: new Date(Date.now() + 60_000).toISOString() }
  it('accepts a full request', () =>
    expect(parseNewFollowUp(body)).toMatchObject({ ok: true, value: { message: 'Hello', kind: 'other' } }))
  it.each([
    [null, 'contactRequired'],
    [{ ...body, message_text: ' ' }, 'messageInvalid'],
    [{ ...body, message_text: 'x'.repeat(1001) }, 'messageInvalid'],
    [{ ...body, due_at: '' }, 'dateInvalid'],
  ])('explains what is wrong %#', (input, error) => expect(parseNewFollowUp(input)).toEqual({ ok: false, error }))
})

describe('parseSettings', () => {
  const parse = (over: object) => parseSettings({ ...DEFAULT_SETTINGS, ...over })
  it('accepts the defaults', () => expect(parse({})).toEqual({ ok: true, value: DEFAULT_SETTINGS }))
  it('stores the phone number in one form', () =>
    expect(parse({ report_phone: '+91 98765 43210' })).toMatchObject({ value: { report_phone: '+919876543210' } }))
  it.each([
    [{ timezone: 'Mars/Base' }, 'timezoneInvalid'],
    [{ send_time: '25:00' }, 'timeInvalid'],
    [{ report_phone: '98765 43210' }, 'phoneInvalid'],
    [{ report_enabled: true }, 'reportIncomplete'],
  ])('rejects %o', (over, error) => expect(parse(over)).toEqual({ ok: false, error }))
})

describe('templateFits', () => {
  const template = (over: object) => ({ status: 'APPROVED', body_text: 'Hi {{1}}, about {{2}}', ...over }) as MessageTemplate
  it('takes up to two variables for a follow-up and exactly three for a report', () => {
    expect(templateFits(template({}), 'message')).toBe(true)
    expect(templateFits(template({}), 'report')).toBe(false)
    const three = template({ body_text: '{{1}} {{2}} {{3}}' })
    expect(templateFits(three, 'message')).toBe(false)
    expect(templateFits(three, 'report')).toBe(true)
  })
  it.each([
    { status: 'PENDING' },
    { header_type: 'text', header_content: 'Hi {{1}}' },
    { buttons: [{ type: 'URL', text: 'Open', url: 'https://x.example/{{1}}' }] },
  ])('refuses %o', (over) => expect(templateFits(template(over), 'message')).toBe(false))
})
