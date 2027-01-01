import { expect, it } from 'vitest'
import { groupReport, type ReportRow } from './report'

it('adds the ads up into one line and puts the best source first', () => {
  const row = (over: Partial<ReportRow>): ReportRow => ({
    source: 'ad',
    ad: null,
    people: 1,
    customers: 0,
    won: {},
    open: {},
    ...over,
  })
  const groups = groupReport([
    row({ source: 'whatsapp', people: 9, customers: 2 }),
    row({ ad: 'Diwali', people: 4, customers: 2, won: { INR: 100 } }),
    row({ ad: 'Summer', people: 3, customers: 1, won: { INR: 50, USD: 5 } }),
  ])
  expect(groups.map((g) => [g.source, g.people, g.customers, g.won, g.ads.length])).toEqual([
    ['ad', 7, 3, { INR: 150, USD: 5 }, 2],
    ['whatsapp', 9, 2, {}, 0],
  ])
})
