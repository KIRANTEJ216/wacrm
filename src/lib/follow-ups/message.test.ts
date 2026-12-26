import { expect, it } from 'vitest'
import { cleanTopic, fillMessage, formatAtRisk } from './message'

it('fills the message, with safe words for missing values', () => {
  expect(fillMessage('Hi {name}, about {topic}', 'Ravi', '3BHK quote')).toBe('Hi Ravi, about 3BHK quote')
  expect(fillMessage('Hi {name}, about {topic}', null, '')).toBe('Hi there, about your enquiry')
})

it('does not fill placeholders that arrive inside a name', () => {
  expect(fillMessage('Hi {name}, about {topic}', '{topic}', 'x')).toBe('Hi topic, about x')
})

it('keeps topics to one short line', () => {
  expect(cleanTopic('  site\nvisit  ')).toBe('site visit')
  expect(cleanTopic('a'.repeat(200))).toHaveLength(80)
  expect(cleanTopic(5)).toBe('')
})

it('never adds different currencies together', () => {
  expect(formatAtRisk([], 'INR')).toContain('0')
  const text = formatAtRisk([{ currency: 'INR', value: 500 }, { currency: 'USD', value: 20 }], 'INR')
  expect(text).toMatch(/500.* \+ .*20/)
})
