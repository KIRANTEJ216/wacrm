import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getT } from '@/lib/i18n/translate'
import { replyTemplateFits } from '@/lib/leads/reply'
import { isLeadKind } from '@/lib/leads/types'
import { parseSourceSettings } from '@/lib/leads/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'

const t = getT('LeadSources.errors')
const refuse = (key: string, status = 400) => NextResponse.json({ error: t(key) }, { status })

/** PUT /api/leads/sources/[kind] — admin+. Saves what happens to each lead. */
export async function PUT(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:leads:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { kind } = await params
    if (!isLeadKind(kind)) return refuse('sourceUnknown', 404)
    const parsed = parseSourceSettings(await request.json().catch(() => null))
    if (!parsed.ok) return refuse(parsed.error)
    const settings = parsed.value

    if (settings.template_name) {
      const { row } = await resolveTemplateRow(supabase, accountId, settings.template_name, settings.template_language)
      if (!row || !replyTemplateFits(row)) return refuse('templateUnfit')
    }
    if (settings.pipeline_id) {
      const { data, error } = await supabase
        .from('pipeline_stages')
        .select('id, pipeline:pipelines!inner(account_id)')
        .eq('id', settings.stage_id)
        .eq('pipeline_id', settings.pipeline_id)
        .eq('pipeline.account_id', accountId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) return refuse('stageRequired')
    }
    if (settings.assign_user_ids.length > 0) {
      const { data, error } = await supabase
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .neq('account_role', 'viewer')
        .in('user_id', settings.assign_user_ids)
      if (error) throw new Error(error.message)
      // Someone who has left since is dropped instead of blocking the save.
      const members = new Set((data ?? []).map((p) => p.user_id))
      settings.assign_user_ids = settings.assign_user_ids.filter((id) => members.has(id))
    }

    const { data: saved, error } = await supabaseAdmin()
      .from('lead_sources')
      .update({ ...settings, updated_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('kind', kind)
      .select('id')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!saved) return refuse('linkFirst', 409)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
