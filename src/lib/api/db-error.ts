import { NextResponse } from 'next/server'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors.auth')

/**
 * 500 for a failed query. The database's own text goes to the server log
 * only: it can name tables, columns and constraints.
 */
export function databaseErrorResponse(context: string, error: unknown): NextResponse {
  console.error(`[${context}] database error:`, error)
  return NextResponse.json({ error: t('internal') }, { status: 500 })
}
