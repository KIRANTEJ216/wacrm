import { cleanTopic, messageValues } from '@/lib/follow-ups/message'
import { templateFits } from '@/lib/follow-ups/validate'
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators'
import type { MessageTemplate } from '@/types'
import { LEAD_KIND_NAMES, type Lead, type LeadSource } from './types'

/** Name, product and site: {{1}}, {{2}} and {{3}}. */
const REPLY_VARIABLES = 3
const LATE_AFTER_MS = 24 * 60 * 60 * 1000

export function replyTemplateFits(template: MessageTemplate): boolean {
  const count = extractTemplateVariables(template.body_text).length
  if (count > REPLY_VARIABLES) return false
  // Same rules as Follow-ups, which allow three variables only for the report.
  return templateFits(template, count === REPLY_VARIABLES ? 'report' : 'message')
}

export function replyParams(lead: Pick<Lead, 'name' | 'product' | 'kind'>, bodyText: string): string[] {
  const [name, product] = messageValues(lead.name, cleanTopic(lead.product))
  return [name, product, LEAD_KIND_NAMES[lead.kind]].slice(0, extractTemplateVariables(bodyText).length)
}

/** Why this lead gets no automatic message, or null when it may get one. */
export function replyBlock(
  lead: Pick<Lead, 'kind' | 'lead_type' | 'do_not_disturb' | 'enquired_at' | 'is_test'>,
  source: Pick<LeadSource, 'auto_reply' | 'template_name' | 'reply_types'>,
  now: Date,
): string | null {
  if (!source.auto_reply && !lead.is_test) return 'off'
  if (!source.template_name) return 'no_template'
  if (lead.do_not_disturb) return 'do_not_disturb'
  if (lead.is_test) return null
  // A type IndiaMART adds later stays silent until someone allows it.
  if (lead.kind === 'indiamart' && !source.reply_types.includes(lead.lead_type ?? '')) return 'type_off'
  if (now.getTime() - new Date(lead.enquired_at).getTime() > LATE_AFTER_MS) return 'late'
  return null
}
