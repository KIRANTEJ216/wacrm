import { NextResponse } from 'next/server'
import { databaseErrorResponse } from '@/lib/api/db-error'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { isUuid } from '@/lib/api/v1/pagination'
import { getT } from '@/lib/i18n/translate'
import type { Parsed } from './validate'

const t = getT('Api')

// Create / replace / delete for the two catalog tables, which differ only
// in name and validation. The service-role client bypasses RLS, so every
// statement is scoped by account_id here.

type Table = 'catalog_categories' | 'catalog_items'
type Parse = (body: unknown, accountId: string) => Parsed<object>
type IdContext = { params: Promise<{ id: string }> }

const notFound = () => NextResponse.json({ error: t('common.notFound') }, { status: 404 })

function databaseError(error: { code?: string; message: string }) {
  // Foreign key: the category is gone, or belongs to another account.
  if (error.code === '23503') {
    return NextResponse.json({ error: t('catalog.categoryMissing') }, { status: 400 })
  }
  return databaseErrorResponse('catalog/rows', error)
}

export function createHandler(table: Table, parse: Parse) {
  return async function POST(request: Request) {
    try {
      const { accountId } = await requireRole('agent')
      const parsed = parse(await request.json().catch(() => null), accountId)
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
      const { data, error } = await supabaseAdmin()
        .from(table)
        .insert({ ...parsed.value, account_id: accountId })
        .select('id')
        .single()
      if (error) return databaseError(error)
      return NextResponse.json({ id: data.id }, { status: 201 })
    } catch (err) {
      return toErrorResponse(err)
    }
  }
}

export function replaceHandler(table: Table, parse: Parse) {
  return async function PUT(request: Request, { params }: IdContext) {
    try {
      const { accountId } = await requireRole('agent')
      const { id } = await params
      const parsed = parse(await request.json().catch(() => null), accountId)
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
      if (!isUuid(id)) return notFound()
      const { data, error } = await supabaseAdmin()
        .from(table)
        .update(parsed.value)
        .eq('id', id)
        .eq('account_id', accountId)
        .select('id')
      if (error) return databaseError(error)
      return data?.length ? NextResponse.json({ id }) : notFound()
    } catch (err) {
      return toErrorResponse(err)
    }
  }
}

export function deleteHandler(table: Table) {
  return async function DELETE(_request: Request, { params }: IdContext) {
    try {
      const { accountId } = await requireRole('agent')
      const { id } = await params
      if (!isUuid(id)) return notFound()
      const { data, error } = await supabaseAdmin()
        .from(table)
        .delete()
        .eq('id', id)
        .eq('account_id', accountId)
        .select('id')
      if (error) return databaseError(error)
      return data?.length ? NextResponse.json({ ok: true }) : notFound()
    } catch (err) {
      return toErrorResponse(err)
    }
  }
}
