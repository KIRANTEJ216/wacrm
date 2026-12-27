import { expect, it } from 'vitest'
import type { MessageTemplate } from '@/types'
import { replyBlock, replyParams, replyTemplateFits } from './reply'

const now = new Date('2026-12-26T12:00:00Z')
const lead = { kind: 'indiamart' as const, lead_type: 'W', do_not_disturb: false, enquired_at: '2026-12-26T11:59:00Z', is_test: false }
const source = { auto_reply: true, template_name: 'hello', reply_types: ['W', 'B'] }

it('greets only when allowed', () => {
  expect(replyBlock(lead, source, now)).toBeNull()
  expect(replyBlock(lead, { ...source, auto_reply: false }, now)).toBe('off')
  expect(replyBlock(lead, { ...source, template_name: null }, now)).toBe('no_template')
  expect(replyBlock({ ...lead, do_not_disturb: true }, source, now)).toBe('do_not_disturb')
  expect(replyBlock({ ...lead, lead_type: 'BIZ' }, source, now)).toBe('type_off')
  expect(replyBlock({ ...lead, lead_type: null }, source, now)).toBe('type_off')
  expect(replyBlock({ ...lead, enquired_at: '2026-12-25T11:00:00Z' }, source, now)).toBe('late')
  // JustDial has no known types, so its leads aren't filtered by them.
  expect(replyBlock({ ...lead, kind: 'justdial', lead_type: 'company' }, source, now)).toBeNull()
})

it('a test is sent even while greetings are off', () => {
  expect(replyBlock({ ...lead, is_test: true, lead_type: null }, { ...source, auto_reply: false }, now)).toBeNull()
})

it('fills as many variables as the template has', () => {
  const buyer = { name: 'Asha', product: 'Steel pipes', kind: 'indiamart' as const }
  expect(replyParams(buyer, 'Hi {{1}}, about {{2}} on {{3}}')).toEqual(['Asha', 'Steel pipes', 'IndiaMART'])
  expect(replyParams(buyer, 'Hi {{1}}')).toEqual(['Asha'])
  expect(replyParams(buyer, 'Hello')).toEqual([])
  // Meta refuses an empty value.
  expect(replyParams({ ...buyer, name: null, product: null }, '{{1}} {{2}} {{3}}').every(Boolean)).toBe(true)
})

it('accepts approved templates with up to three variables', () => {
  const template = (body_text: string, status = 'APPROVED') => ({ name: 't', body_text, status }) as MessageTemplate
  expect(replyTemplateFits(template('Hi'))).toBe(true)
  expect(replyTemplateFits(template('{{1}} {{2}} {{3}}'))).toBe(true)
  expect(replyTemplateFits(template('{{1}} {{2}} {{3}} {{4}}'))).toBe(false)
  expect(replyTemplateFits(template('Hi', 'PENDING'))).toBe(false)
})
