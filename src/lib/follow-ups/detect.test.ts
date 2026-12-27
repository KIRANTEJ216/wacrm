import { describe, expect, it } from 'vitest'
import { detectionPrompt, optOutIntent, parseDetection, worthChecking } from './detect'

// Saturday, 14:30 in India.
const now = new Date('2026-12-26T09:00:00Z')
const opts = { now, timeZone: 'Asia/Kolkata', defaultTime: '10:00' }
const answer = (over: object) =>
  JSON.stringify({ promise: true, kind: 'payment', date: '2027-01-01', time: null, topic: 'advance', ...over })

describe('parseDetection', () => {
  it('uses the default time when the lead named none', () => {
    expect(parseDetection(answer({}), opts)).toEqual({
      kind: 'payment',
      topic: 'advance',
      dueAt: new Date('2027-01-01T04:30:00Z'),
    })
  })
  it('keeps a stated time, and reads an answer wrapped in a code fence', () => {
    const got = parseDetection('```json\n' + answer({ time: '17:00' }) + '\n```', opts)
    expect(got?.dueAt.toISOString()).toBe('2027-01-01T11:30:00.000Z')
  })
  it('moves "today" to an hour from now when the default time has gone', () => {
    expect(parseDetection(answer({ date: '2026-12-26' }), opts)?.dueAt.toISOString()).toBe('2026-12-26T10:00:00.000Z')
  })
  it.each([
    ['no promise', '{"promise":false}'],
    ['plain text', 'They will pay on Friday'],
    ['broken JSON', '{"promise":true,'],
    ['a past date', answer({ date: '2026-12-20' })],
    ['a stated time already gone', answer({ date: '2026-12-26', time: '09:00' })],
    ['an impossible date', answer({ date: '2027-02-30' })],
    ['a date too far ahead', answer({ date: '2028-01-01' })],
    ['a missing date', answer({ date: null })],
  ])('ignores %s', (_, raw) => expect(parseDetection(raw, opts)).toBeNull())
  it('falls back on an unknown kind and drops links from the topic', () => {
    expect(parseDetection(answer({ kind: 'x', topic: 'see https://bad.example' }), opts)).toMatchObject({
      kind: 'other',
      topic: '',
    })
  })
})

it('gives the model today and the coming week in the account time zone', () => {
  const prompt = detectionPrompt(now, 'Asia/Kolkata')
  expect(prompt).toContain('14:30 on Saturday 2026-12-26')
  expect(prompt).toContain('Friday 2027-01-01')
})

describe('optOutIntent', () => {
  it.each(['STOP', 'stop.', " Don't message me! ", 'Unsubscribe'])('%s opts out', (text) =>
    expect(optOutIntent(text)).toBe('out'),
  )
  it('START opts back in', () => expect(optOutIntent('Start')).toBe('in'))
  it.each(['stop by my office tomorrow', 'bus stop', '', '👍'])('%s is ordinary chat', (text) =>
    expect(optOutIntent(text)).toBeNull(),
  )
})

it.each([
  ['ok', false],
  ['👍🏽', false],
  ['Thank you!!', false],
  ['Good morning', false],
  ['kal', true],
  ['रेपु కాల్', true],
  ['I will pay on the 5th', true],
])('worthChecking(%s) is %s', (text, expected) => expect(worthChecking(text)).toBe(expected))
