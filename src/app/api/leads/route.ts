import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { canEditSettings } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { captureLink } from '@/lib/leads/link'
import type { LeadSource, LeadSourceView } from '@/lib/leads/types'

const RECENT = 100
const LEAD_COLUMNS =
  'id, kind, lead_type, name, phone, email, company, city, product, message, is_test, enquired_at, created_at, conversation_id, status, reason, reply_status, reply_reason, error'

/** GET /api/leads — any member. The private links are for admins only. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, role } = await getCurrentAccount()
    const admin = supabaseAdmin()
    const [sources, open, recent] = await Promise.all([
      admin.from('lead_sources').select('*').eq('account_id', accountId),
      supabase
        .from('leads')
        .select(LEAD_COLUMNS)
        .eq('account_id', accountId)
        .eq('is_test', false)
        // Also leads whose greeting failed: the buyer has heard nothing.
        .or('status.eq.needs_person,and(status.eq.done,reply_status.eq.failed)')
        .order('created_at', { ascending: false })
        .limit(RECENT),
      supabase
        .from('leads')
        .select(LEAD_COLUMNS)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(RECENT),
    ])
    const failure = sources.error ?? open.error ?? recent.error
    if (failure) throw new Error(failure.message)

    const views = await Promise.all(
      ((sources.data ?? []) as LeadSource[]).map(async (s): Promise<LeadSourceView> => {
        const { data, error } = await supabase
          .from('leads')
          .select('created_at')
          .eq('account_id', accountId)
          .eq('kind', s.kind)
          .eq('is_test', false)
          .order('created_at', { ascending: false })
          .limit(1)
        if (error) throw new Error(error.message)
        return {
          kind: s.kind,
          auto_reply: s.auto_reply,
          template_name: s.template_name,
          template_language: s.template_language,
          reply_types: s.reply_types,
          assign_user_ids: s.assign_user_ids,
          pipeline_id: s.pipeline_id,
          stage_id: s.stage_id,
          link: canEditSettings(role) ? captureLink(request, s.kind, s.token) : null,
          last_lead_at: (data?.[0]?.created_at as string | undefined) ?? null,
        }
      }),
    )
    return NextResponse.json({ sources: views, open: open.data ?? [], recent: recent.data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
