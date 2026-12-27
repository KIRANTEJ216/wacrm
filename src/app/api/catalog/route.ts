import { NextResponse } from 'next/server'
import { databaseErrorResponse } from '@/lib/api/db-error'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadCatalogContent, loadCatalogSettings, SETTINGS_COLUMNS } from '@/lib/catalog/load'
import { parseSettings } from '@/lib/catalog/validate'

// The services / products menu customers get on WhatsApp. GET returns
// everything the Catalog page needs; PUT saves the settings. Reads go
// through RLS, writes through the service role after a role check.

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [settings, content, whatsapp] = await Promise.all([
      loadCatalogSettings(supabase, accountId),
      loadCatalogContent(supabase, accountId),
      supabase.from('whatsapp_config').select('status').eq('account_id', accountId).maybeSingle(),
    ])
    return NextResponse.json({
      settings,
      ...content,
      connected: whatsapp.data?.status === 'connected',
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const parsed = parseSettings(await request.json().catch(() => null))
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const { data, error } = await supabaseAdmin()
      .from('catalog_settings')
      .upsert({ account_id: accountId, ...parsed.value }, { onConflict: 'account_id' })
      .select(SETTINGS_COLUMNS)
      .single()
    if (error) return databaseErrorResponse('catalog', error)
    return NextResponse.json({ settings: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
