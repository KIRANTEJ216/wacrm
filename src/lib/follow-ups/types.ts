export const FOLLOW_UP_KINDS = ['callback', 'payment', 'decision', 'visit', 'other'] as const
export type FollowUpKind = (typeof FOLLOW_UP_KINDS)[number]

export type FollowUpStatus =
  | 'suggested'
  | 'scheduled'
  | 'sending'
  | 'sent'
  | 'done'
  | 'cancelled'
  | 'failed'

export interface FollowUp {
  id: string
  account_id: string
  contact_id: string
  conversation_id: string
  source: 'promise' | 'manual'
  kind: FollowUpKind
  topic: string
  quote: string | null
  message_text: string
  due_at: string
  status: FollowUpStatus
  reason: string | null
  error: string | null
  created_by: string | null
  sent_at: string | null
  created_at: string
  updated_at: string
}

export interface FollowUpSettings {
  account_id: string
  is_enabled: boolean
  detect_promises: boolean
  auto_send: boolean
  timezone: string
  send_time: string
  message_text: string
  template_name: string | null
  template_language: string | null
  report_enabled: boolean
  report_time: string
  report_phone: string | null
  report_template_name: string | null
  report_template_language: string | null
}

export interface FollowUpStats {
  waiting: number
  missed: number
  atRisk: { currency: string; value: number }[]
}

export const DEFAULT_SETTINGS: Omit<FollowUpSettings, 'account_id'> = {
  is_enabled: false,
  detect_promises: true,
  auto_send: false,
  timezone: 'Asia/Kolkata',
  send_time: '10:00',
  message_text: 'Hi {name}, following up as promised about {topic}. Is now a good time?',
  template_name: null,
  template_language: null,
  report_enabled: false,
  report_time: '19:00',
  report_phone: null,
  report_template_name: null,
  report_template_language: null,
}

export const MAX_MESSAGE_LENGTH = 1000
export const MAX_TOPIC_LENGTH = 80
/** How far ahead a promise or a manual follow-up may be. */
export const MAX_DAYS_AHEAD = 180
