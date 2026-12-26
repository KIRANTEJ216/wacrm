import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { DEFAULT_SETTINGS } from '@/lib/follow-ups/types'
import { parseSettings, templateFits } from '@/lib/follow-ups/validate'
import { getT } from '@/lib/i18n/translate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'

const t = getT('FollowUps.errors')

/** GET /api/follow-ups/settings — any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('follow_up_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const settings = data ?? { account_id: accountId, ...DEFAULT_SETTINGS }
    return NextResponse.json({
      settings: {
        ...settings,
        // Postgres returns TIME as HH:MM:SS; the form and validator use HH:MM.
        send_time: settings.send_time.slice(0, 5),
        report_time: settings.report_time.slice(0, 5),
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT /api/follow-ups/settings — admin+. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:follow-ups:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseSettings(await request.json().catch(() => null))
    if (!parsed.ok) return NextResponse.json({ error: t(parsed.error) }, { status: 400 })
    const settings = parsed.value

    const checks = [
      { use: 'message', name: settings.template_name, language: settings.template_language, error: 'templateUnfit' },
      {
        use: 'report',
        name: settings.report_template_name,
        language: settings.report_template_language,
        error: 'reportTemplateUnfit',
      },
    ] as const
    for (const check of checks) {
      if (!check.name) continue
      const { row } = await resolveTemplateRow(supabase, accountId, check.name, check.language)
      if (!row || !templateFits(row, check.use)) {
        return NextResponse.json({ error: t(check.error) }, { status: 400 })
      }
    }

    const { error } = await supabaseAdmin()
      .from('follow_up_settings')
      .upsert({ account_id: accountId, ...settings, updated_at: new Date().toISOString() })
    if (error) throw new Error(error.message)
    return NextResponse.json({ settings: { account_id: accountId, ...settings } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
