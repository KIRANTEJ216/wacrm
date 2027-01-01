type Money = Record<string, number>

/** One row of the `lead_source_report` database function. */
export interface ReportRow {
  source: 'indiamart' | 'justdial' | 'ad' | 'whatsapp' | 'added'
  ad: string | null
  people: number
  customers: number
  won: Money
  open: Money
}

export interface ReportGroup extends Omit<ReportRow, 'ad'> {
  /** The single ads, best first. Empty for every other source. */
  ads: ReportRow[]
}

function add(into: Money, from: Money): void {
  for (const [currency, value] of Object.entries(from)) into[currency] = (into[currency] ?? 0) + Number(value)
}

/** One line per source, the one with the most customers first. */
export function groupReport(rows: ReportRow[]): ReportGroup[] {
  const groups = new Map<string, ReportGroup>()
  for (const row of rows) {
    let group = groups.get(row.source)
    if (!group) {
      group = { source: row.source, people: 0, customers: 0, won: {}, open: {}, ads: [] }
      groups.set(row.source, group)
    }
    group.people += row.people
    group.customers += row.customers
    add(group.won, row.won)
    add(group.open, row.open)
    if (row.source === 'ad') group.ads.push(row)
  }
  return [...groups.values()].sort((a, b) => b.customers - a.customers || b.people - a.people)
}
