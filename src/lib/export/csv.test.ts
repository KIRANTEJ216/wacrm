import { describe, expect, it } from 'vitest'
import { parseContactCsv } from '@/lib/contacts/parse-contact-csv'
import { toCsv } from './csv'

describe('toCsv', () => {
  it('quotes cells and keeps commas and quotes', () => {
    expect(toCsv([['a,b', 'say "hi"', null, 5]])).toBe('\uFEFF"a,b","say ""hi""","","5"')
  })

  it('stops a spreadsheet from running a name as a formula', () => {
    const csv = toCsv([['=HYPERLINK("http://x")', '@cmd', '-2+3+cmd|x', '+91 98765 43210', -5]])
    expect(csv).toContain(`"'=HYPERLINK`)
    expect(csv).toContain(`"'@cmd"`)
    expect(csv).toContain(`"'-2+3+cmd|x"`)
    expect(csv).toContain('"+91 98765 43210"')
    expect(csv).toContain('"-5"')
  })

  it('can be imported again', () => {
    const csv = toCsv([
      ['phone', 'name', 'email', 'company', 'tags', 'created_at'],
      ['+919876543210', 'Asha\nRao', 'a@x.in', 'Rao, Sons', 'VIP; Hot', '2027-01-01'],
    ])
    expect(parseContactCsv(csv).rows).toEqual([
      { phone: '+919876543210', name: 'Asha Rao', email: 'a@x.in', company: 'Rao, Sons', tagNames: ['VIP', 'Hot'] },
    ])
  })
})
