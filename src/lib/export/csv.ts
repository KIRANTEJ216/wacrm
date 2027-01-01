/** A phone number may start with "+" and still be safe; anything else may not. */
const PHONE = /^\+?[\d\s().-]+$/

/**
 * One CSV cell. Names and messages come from strangers, and a spreadsheet runs
 * a cell that starts with = + - or @ as a formula, so those get a leading
 * apostrophe. Line breaks become spaces because our own import reads by line.
 */
function cell(value: string | number | null | undefined): string {
  const text = String(value ?? '').replace(/\s*[\r\n]+\s*/g, ' ')
  const safe = typeof value !== 'number' && /^[=+\-@\t]/.test(text) && !PHONE.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

export type CsvRow = (string | number | null | undefined)[]

export function toCsv(rows: CsvRow[]): string {
  // The byte-order mark makes Excel read names in Hindi, Telugu etc. correctly.
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`
}

export function downloadCsv(name: string, rows: CsvRow[]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
