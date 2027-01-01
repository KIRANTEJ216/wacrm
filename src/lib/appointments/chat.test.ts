import { expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('@/lib/flows/meta-send', () => ({}))

import { asksToBook, decodeStep, encodeStep } from './chat'

const ID = '11111111-1111-4111-8111-111111111111'
const MOVE = '22222222-2222-4222-8222-222222222222'

it('reads back every step, within the 200 characters a list row allows', () => {
  const at = new Date('2027-01-04T05:00:00Z')
  for (const step of [
    { step: 'services', move: MOVE },
    { step: 'days', service: ID, page: 2, move: '' },
    { step: 'times', service: ID, date: '2027-01-04', page: 1, move: MOVE },
    { step: 'confirm', service: ID, at, move: MOVE },
    { step: 'book', service: ID, at, move: '' },
    { step: 'cancel', id: MOVE },
    { step: 'cancelled', id: MOVE },
    { step: 'keep' },
  ] as const) {
    const id = encodeStep(step)
    expect(id.length).toBeLessThanOrEqual(200)
    expect(decodeStep(id)).toEqual(step)
  }
  expect(decodeStep('fla_appt:nonsense:x')).toEqual({ step: 'services', move: '' })
})

it('spots a request to book in a short message only', () => {
  const words = ['appointment', 'book a slot']
  expect(asksToBook(words, 'Appointment?')).toBe(true)
  expect(asksToBook(words, 'hi, can I book a slot')).toBe(true)
  expect(asksToBook(words, 'my appointments')).toBe(false)
  expect(asksToBook(words, 'I had an appointment last week and the report never came')).toBe(false)
  expect(asksToBook(['अपॉइंटमेंट'], 'अपॉइंटमेंट चाहिए')).toBe(true)
  expect(asksToBook([' '], 'hello')).toBe(false)
})
