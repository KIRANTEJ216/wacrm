import { isValidTimeZone } from '@/lib/automations/time-of-day'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators'
import type { MessageTemplate } from '@/types'
import { cleanTopic } from './message'
import {
  FOLLOW_UP_KINDS,
  MAX_DAYS_AHEAD,
  MAX_MESSAGE_LENGTH,
  type FollowUpKind,
  type FollowUpSettings,
} from './types'

/** Error codes are keys under `FollowUps.errors` in the message files. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const REPORT_VARIABLES = 3
const MESSAGE_VARIABLES = 2

export function parseMessage(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.trim() : ''
  return text && Array.from(text).length <= MAX_MESSAGE_LENGTH ? text : null
}

/** A past time means "as soon as possible". */
export function parseDueAt(raw: unknown, now = new Date()): Date | null {
  const due = typeof raw === 'string' ? new Date(raw) : null
  if (!due || Number.isNaN(due.getTime())) return null
  if (due.getTime() > now.getTime() + MAX_DAYS_AHEAD * 86_400_000) return null
  return due < now ? now : due
}

export interface NewFollowUp {
  contactId: string
  kind: FollowUpKind
  topic: string
  message: string
  dueAt: Date
}

export function parseNewFollowUp(body: Record<string, unknown> | null): Checked<NewFollowUp> {
  if (typeof body?.contact_id !== 'string' || !body.contact_id) return fail('contactRequired')
  const message = parseMessage(body.message_text)
  if (!message) return fail('messageInvalid')
  const dueAt = parseDueAt(body.due_at)
  if (!dueAt) return fail('dateInvalid')
  return {
    ok: true,
    value: {
      contactId: body.contact_id,
      kind: FOLLOW_UP_KINDS.find((k) => k === body.kind) ?? 'other',
      topic: cleanTopic(body.topic),
      message,
      dueAt,
    },
  }
}

export type SettingsInput = Omit<FollowUpSettings, 'account_id'>

function text(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

export function parseSettings(body: Record<string, unknown> | null): Checked<SettingsInput> {
  if (!body) return fail('settingsInvalid')
  const message = parseMessage(body.message_text)
  if (!message) return fail('messageInvalid')
  if (!isValidTimeZone(body.timezone)) return fail('timezoneInvalid')
  const sendTime = text(body.send_time)
  const reportTime = text(body.report_time)
  if (!sendTime || !TIME.test(sendTime) || !reportTime || !TIME.test(reportTime)) return fail('timeInvalid')

  const reportEnabled = body.report_enabled === true
  const rawPhone = text(body.report_phone)
  const phone = rawPhone ? parseInternationalPhone(rawPhone) : null
  if (rawPhone && !phone) return fail('phoneInvalid')
  const reportTemplate = text(body.report_template_name)
  if (reportEnabled && (!phone || !reportTemplate)) return fail('reportIncomplete')

  return {
    ok: true,
    value: {
      is_enabled: body.is_enabled === true,
      detect_promises: body.detect_promises === true,
      auto_send: body.auto_send === true,
      timezone: body.timezone,
      send_time: sendTime,
      message_text: message,
      template_name: text(body.template_name),
      template_language: text(body.template_language),
      report_enabled: reportEnabled,
      report_time: reportTime,
      report_phone: phone ? `+${phone}` : null,
      report_template_name: reportTemplate,
      report_template_language: text(body.report_template_language),
    },
  }
}

/** Only templates whose every variable we can fill, so a send never fails at Meta for a missing value. */
export function templateFits(template: MessageTemplate, use: 'message' | 'report'): boolean {
  if (template.status !== 'APPROVED') return false
  if (template.header_type === 'text' && extractTemplateVariables(template.header_content ?? '').length > 0) {
    return false
  }
  const needsButtonValue = (template.buttons ?? []).some(
    (b) => b.type === 'COPY_CODE' || (b.type === 'URL' && b.url.includes('{{')),
  )
  if (needsButtonValue) return false
  const count = extractTemplateVariables(template.body_text).length
  return use === 'report' ? count === REPORT_VARIABLES : count <= MESSAGE_VARIABLES
}
