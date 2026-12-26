export const LEAD_KINDS = ['indiamart', 'justdial'] as const
export type LeadKind = (typeof LEAD_KINDS)[number]

/** Names people see; brand names, so the same in every language. */
export const LEAD_KIND_NAMES: Record<LeadKind, string> = {
  indiamart: 'IndiaMART',
  justdial: 'JustDial',
}

export function isLeadKind(value: unknown): value is LeadKind {
  return LEAD_KINDS.some((k) => k === value)
}

/** IndiaMART's lead types: direct enquiry, buy-lead, phone call, WhatsApp, catalog view. */
export const INDIAMART_TYPES = ['W', 'B', 'P', 'WA', 'BIZ'] as const

export type LeadStatus = 'received' | 'processing' | 'done' | 'needs_person' | 'handled'
export type ReplyStatus = 'sending' | 'sent' | 'skipped' | 'failed'

/** What an incoming request says, before it is stored. */
export interface ParsedLead {
  externalId: string
  leadType: string | null
  name: string | null
  /** Digits with country code, or null when there is no usable mobile number. */
  phone: string | null
  email: string | null
  company: string | null
  city: string | null
  product: string | null
  message: string | null
  doNotDisturb: boolean
  enquiredAt: Date
  payload: Record<string, unknown>
}

export interface Lead {
  id: string
  account_id: string
  source_id: string
  kind: LeadKind
  external_id: string
  lead_type: string | null
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  city: string | null
  product: string | null
  message: string | null
  do_not_disturb: boolean
  is_test: boolean
  enquired_at: string
  contact_id: string | null
  conversation_id: string | null
  status: LeadStatus
  reason: string | null
  reply_status: ReplyStatus | null
  reply_reason: string | null
  error: string | null
  created_at: string
}

export interface LeadSourceSettings {
  auto_reply: boolean
  template_name: string | null
  template_language: string | null
  reply_types: string[]
  assign_user_ids: string[]
  pipeline_id: string | null
  stage_id: string | null
}

export interface LeadSource extends LeadSourceSettings {
  id: string
  account_id: string
  kind: LeadKind
  token: string
}

/** A source as the page gets it: the link only for people who may copy it. */
export type LeadSourceView = LeadSourceSettings & {
  kind: LeadKind
  link: string | null
  last_lead_at: string | null
}
