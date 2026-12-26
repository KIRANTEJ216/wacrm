import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate, engineSendText } from '@/lib/automations/meta-send'
import { minutesInTimeZone } from '@/lib/automations/time-of-day'
import { DEFAULT_CURRENCY } from '@/lib/currency'
import { decrypt } from '@/lib/whatsapp/encryption'
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators'
import { formatAtRisk, messageValues } from './message'
import { localDate } from './time'
import type { FollowUp, FollowUpSettings, FollowUpStats } from './types'

/** Five minutes short of WhatsApp's 24 hours, so a slow send can't fall outside. */
const FREE_TEXT_WINDOW_MS = (24 * 60 - 5) * 60 * 1000

export function canSendFreeText(lastInboundAt: string | null | undefined, now: Date): boolean {
  return !!lastInboundAt && now.getTime() - new Date(lastInboundAt).getTime() < FREE_TEXT_WINDOW_MS
}

export function isReportDue(settings: Pick<FollowUpSettings, 'report_time' | 'timezone'>, now: Date): boolean {
  const [h, m] = settings.report_time.split(':').map(Number)
  return minutesInTimeZone(now, settings.timezone) >= h * 60 + m
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500)
}

/** Sends every due follow-up once. A failure goes to a person; nothing is retried. */
export async function dispatchDueFollowUps(): Promise<{ sent: number; failed: number }> {
  const db = supabaseAdmin()
  const { data, error } = await db.rpc('claim_due_follow_ups', { p_limit: 20 })
  if (error) throw new Error(error.message)

  let sent = 0
  let failed = 0
  for (const row of (data ?? []) as FollowUp[]) {
    let patch: Record<string, unknown>
    try {
      patch = (await sendOne(row))
        ? { status: 'sent', sent_at: new Date().toISOString(), error: null }
        : { status: 'failed', reason: 'no_template' }
    } catch (err) {
      console.error(`[follow-ups] sending ${row.id} failed:`, err)
      patch = { status: 'failed', reason: 'send_failed', error: errorText(err) }
    }
    if (patch.status === 'sent') sent++
    else failed++
    const { error: updateError } = await db
      .from('follow_ups')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'sending')
    if (updateError) console.error(`[follow-ups] saving ${row.id} failed:`, updateError)
  }
  return { sent, failed }
}

/** False when a template is needed and none is chosen. */
async function sendOne(row: FollowUp): Promise<boolean> {
  const db = supabaseAdmin()
  const [settingsRes, conversationRes, contactRes, configRes] = await Promise.all([
    db.from('follow_up_settings').select('*').eq('account_id', row.account_id).single(),
    db.from('conversations').select('last_inbound_at').eq('id', row.conversation_id).single(),
    db.from('contacts').select('name').eq('id', row.contact_id).single(),
    db.from('whatsapp_config').select('user_id').eq('account_id', row.account_id).maybeSingle(),
  ])
  const failure = settingsRes.error ?? conversationRes.error ?? contactRes.error ?? configRes.error
  if (failure) throw new Error(failure.message)

  const settings = settingsRes.data as FollowUpSettings
  const target = {
    accountId: row.account_id,
    userId: (row.created_by ?? configRes.data?.user_id ?? '') as string,
    conversationId: row.conversation_id,
    contactId: row.contact_id,
  }
  if (canSendFreeText(conversationRes.data?.last_inbound_at as string | null, new Date())) {
    await engineSendText({ ...target, text: row.message_text })
    return true
  }
  if (!settings.template_name) return false

  const { row: template, language } = await resolveTemplateRow(
    db,
    row.account_id,
    settings.template_name,
    settings.template_language,
  )
  if (!template) return false
  const count = extractTemplateVariables(template.body_text).length
  await engineSendTemplate({
    ...target,
    templateName: settings.template_name,
    language,
    params: messageValues(contactRes.data?.name as string | null, row.topic).slice(0, count),
  })
  return true
}

export async function loadStats(accountId: string): Promise<FollowUpStats> {
  const { data, error } = await supabaseAdmin().rpc('follow_up_stats', { p_account: accountId })
  if (error) throw new Error(error.message)
  return data as FollowUpStats
}

/** Sends the owner's report to each account whose local report time has passed today. */
export async function sendDueReports(now = new Date()): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db
    .from('follow_up_settings')
    .select('*')
    .eq('is_enabled', true)
    .eq('report_enabled', true)
  if (error) throw new Error(error.message)

  let sent = 0
  for (const settings of (data ?? []) as FollowUpSettings[]) {
    if (!isReportDue(settings, now)) continue
    const key = { account_id: settings.account_id, report_date: localDate(now, settings.timezone) }
    const { data: existing } = await db.from('follow_up_reports').select('status').match(key).maybeSingle()
    if (existing) continue
    // The primary key makes this insert the claim: a second runner fails here.
    const { error: claimError } = await db.from('follow_up_reports').insert(key)
    if (claimError) {
      if (claimError.code !== '23505') console.error('[follow-ups] report claim failed:', claimError)
      continue
    }
    let patch: Record<string, unknown>
    try {
      const stats = await loadStats(settings.account_id)
      await sendReport(settings, stats)
      patch = { status: 'sent', stats }
      sent++
    } catch (err) {
      console.error(`[follow-ups] report for ${settings.account_id} failed:`, err)
      patch = { status: 'failed', error: errorText(err) }
    }
    const { error: saveError } = await db.from('follow_up_reports').update(patch).match(key)
    if (saveError) console.error('[follow-ups] saving the report failed:', saveError)
  }
  return sent
}

async function sendReport(settings: FollowUpSettings, stats: FollowUpStats): Promise<void> {
  const db = supabaseAdmin()
  const { report_phone: to, report_template_name: templateName } = settings
  if (!to || !templateName) throw new Error('The report needs a phone number and a template.')

  const [configRes, accountRes, resolved] = await Promise.all([
    db
      .from('whatsapp_config')
      .select('phone_number_id, access_token')
      .eq('account_id', settings.account_id)
      .maybeSingle(),
    db.from('accounts').select('default_currency').eq('id', settings.account_id).maybeSingle(),
    resolveTemplateRow(db, settings.account_id, templateName, settings.report_template_language),
  ])
  if (configRes.error || !configRes.data) throw new Error('WhatsApp is not connected.')
  if (!resolved.row) throw new Error('The report template was not found.')

  await sendTemplateMessage({
    phoneNumberId: configRes.data.phone_number_id as string,
    accessToken: decrypt(configRes.data.access_token as string),
    to,
    accountId: settings.account_id,
    templateName,
    language: resolved.language,
    template: resolved.row,
    params: [
      String(stats.waiting),
      String(stats.missed),
      formatAtRisk(stats.atRisk, (accountRes.data?.default_currency as string) ?? DEFAULT_CURRENCY),
    ],
  })
}
