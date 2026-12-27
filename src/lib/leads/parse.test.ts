import { describe, expect, it } from 'vitest'
import { leadPhone, parseLeads } from './parse'

const now = new Date('2026-12-26T12:00:00Z')

describe('leadPhone', () => {
  it.each([
    ['+91-9876543210', '919876543210'],
    ['98765 43210', '919876543210'],
    ['09876543210', '919876543210'],
    ['919876543210', '919876543210'],
    ['+971 50 123 4567', '971501234567'],
  ])('reads %s', (raw, digits) => {
    expect(leadPhone(raw)).toBe(digits)
  })

  it.each(['', '022 2345 6789', '+91 22 2345 6789', '12345', undefined, {}])('refuses %s', (raw) => {
    expect(leadPhone(raw)).toBeNull()
  })

  it('falls back to the next number', () => {
    expect(leadPhone('022 2345 6789', '9876543210')).toBe('919876543210')
  })
})

describe('IndiaMART', () => {
  const lead = {
    UNIQUE_QUERY_ID: '1234567890',
    QUERY_TYPE: 'W',
    QUERY_TIME: '2026-12-26 15:30:00',
    SENDER_NAME: 'Asha',
    SENDER_MOBILE: '+91-9876543210',
    SENDER_COUNTRY_ISO: 'IN',
    QUERY_PRODUCT_NAME: 'Steel <b>pipes</b>',
    QUERY_MESSAGE: 'Need 50<br>Urgent',
  }

  it('reads a pushed lead, with its time taken as Indian time', () => {
    const [parsed] = parseLeads('indiamart', { CODE: 200, STATUS: 'SUCCESS', RESPONSE: lead }, now)
    expect(parsed).toMatchObject({
      externalId: '1234567890',
      leadType: 'W',
      name: 'Asha',
      phone: '919876543210',
      product: 'Steel pipes',
      message: 'Need 50\nUrgent',
      enquiredAt: new Date('2026-12-26T10:00:00Z'),
    })
  })

  it('reads several leads, and drops the placeholder name', () => {
    const parsed = parseLeads('indiamart', { RESPONSE: [lead, { ...lead, UNIQUE_QUERY_ID: '2', SENDER_NAME: 'IndiaMART Buyer' }] }, now)
    expect(parsed.map((p) => [p.externalId, p.name])).toEqual([['1234567890', 'Asha'], ['2', null]])
  })

  it('does not take a foreign number without its country code for an Indian one', () => {
    const abroad = { ...lead, SENDER_COUNTRY_ISO: 'AE' }
    expect(parseLeads('indiamart', { RESPONSE: { ...abroad, SENDER_MOBILE: '9876543210' } }, now)[0].phone).toBeNull()
    expect(parseLeads('indiamart', { RESPONSE: { ...abroad, SENDER_MOBILE: '+971-501234567' } }, now)[0].phone).toBe('971501234567')
  })

  it.each([{}, { CODE: 200, RESPONSE: {} }, { RESPONSE: 'test' }, 'text', null, []])('finds no lead in %j', (body) => {
    expect(parseLeads('indiamart', body, now)).toEqual([])
  })
})

describe('JustDial', () => {
  const lead = { leadid: 'JD1', name: 'Ravi', mobile: '9876543210', category: 'Interior designers', area: 'Kukatpally', city: 'Hyderabad', date: '2026-12-26', time: '09:15:00', dncmobile: '0' }

  it('reads a lead whatever the case of its field names', () => {
    const upper = Object.fromEntries(Object.entries(lead).map(([k, v]) => [k.toUpperCase(), v]))
    for (const fields of [lead, upper]) {
      expect(parseLeads('justdial', fields, now)[0]).toMatchObject({
        externalId: 'JD1',
        phone: '919876543210',
        product: 'Interior designers',
        city: 'Kukatpally, Hyderabad',
        doNotDisturb: false,
        enquiredAt: new Date('2026-12-26T03:45:00Z'),
      })
    }
  })

  it('respects do not disturb, and gives the same lead the same id when it has none', () => {
    const { leadid: _, ...noId } = lead
    const [a] = parseLeads('justdial', { ...noId, dncmobile: '1' }, now)
    const [b] = parseLeads('justdial', { ...noId, dncmobile: '1' }, new Date('2026-12-27T12:00:00Z'))
    expect(a.doNotDisturb).toBe(true)
    expect(a.externalId).toMatch(/^sha-/)
    expect(b.externalId).toBe(a.externalId)
  })

  it('finds no lead in an empty test request', () => {
    expect(parseLeads('justdial', {}, now)).toEqual([])
  })
})
