import type { SupabaseClient } from '@supabase/supabase-js'
import { addContactTags, findOrCreateContact, resolveAuditUserId } from '@/lib/api/v1/contacts'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { nextInRotation } from '@/lib/assignment/rotation'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { replyBlock, replyParams, replyTemplateFits } from './reply'
import { LEAD_KIND_NAMES, type Lead, type LeadSource } from './types'

/** A claim older than this belongs to a server that stopped half-way. */
const STUCK_AFTER_MS = 5 * 60 * 1000

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500)
}

async function save(db: SupabaseClient, id: string, patch: Partial<Lead> & { replied_at?: string }) {
  const { error } = await db
    .from('leads')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

/** Handles each stored lead. Never throws: a failure is left for a person. */
export async function processLeads(ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await processLead(id)
    } catch (err) {
      console.error(`[leads] processing ${id} failed:`, err)
      await save(supabaseAdmin(), id, {
        status: 'needs_person',
        reason: 'failed',
        error: errorText(err),
      }).catch((e) => console.error(`[leads] saving ${id} failed:`, e))
    }
  }
}

/** Picks up leads that were stored but not finished, for example after a restart. */
export async function processUnfinishedLeads(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - STUCK_AFTER_MS).toISOString()
  const { data, error } = await supabaseAdmin()
    .from('leads')
    .select('id')
    .in('status', ['received', 'processing'])
    .lt('created_at', before)
    .order('created_at')
    .limit(20)
  if (error) throw new Error(error.message)
  const ids = (data ?? []).map((row) => row.id as string)
  await processLeads(ids)
  return ids.length
}

async function claim(db: SupabaseClient, id: string): Promise<Lead | null> {
  const stuck = new Date(Date.now() - STUCK_AFTER_MS).toISOString()
  const { data, error } = await db
    .from('leads')
    .update({ status: 'processing', claimed_at: new Date().toISOString() })
    .eq('id', id)
    .or(`status.eq.received,and(status.eq.processing,claimed_at.lt.${stuck})`)
    .select('*')
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as Lead | null
}

async function processLead(id: string): Promise<void> {
  const db = supabaseAdmin()
  const lead = await claim(db, id)
  if (!lead) return
  if (!lead.phone) {
    await save(db, id, { status: 'needs_person', reason: 'no_phone' })
    return
  }
  const { data, error } = await db.from('lead_sources').select('*').eq('id', lead.source_id).single()
  if (error) throw new Error(error.message)
  const source = data as LeadSource

  const userId = await resolveAuditUserId(db, lead.account_id)
  const contactId = await saveContact(db, lead, lead.phone, userId)
  const conversation = await findOrCreateConversationRow(db, lead.account_id, contactId, userId)
  await save(db, id, { contact_id: contactId, conversation_id: conversation.id })

  await addNote(db, lead, contactId, userId)
  await showEnquiry(db, lead, conversation.id)
  const assignee = await assign(db, lead, source, conversation.id)
  await addDeal(db, lead, source, { contactId, conversationId: conversation.id, userId, assignee })
  await reply(db, lead, source, { contactId, conversationId: conversation.id, userId })
  // Last, so an automation started by the tag sees a finished lead.
  await addContactTags(db, lead.account_id, userId, contactId, [LEAD_KIND_NAMES[lead.kind]])
  await save(db, id, { status: 'done' })
}

/** Creates the contact, or fills in only what an existing one is missing. */
async function saveContact(db: SupabaseClient, lead: Lead, phone: string, userId: string): Promise<string> {
  const { id, created } = await findOrCreateContact(db, lead.account_id, userId, {
    phone: `+${phone}`,
    name: lead.name,
    email: lead.email,
    company: lead.company,
  })
  if (created) return id

  const { data, error } = await db.from('contacts').select('name, phone, email, company').eq('id', id).single()
  if (error) throw new Error(error.message)
  const patch: Record<string, string> = {}
  const unnamed = !data.name || data.name.replace(/\D/g, '') === String(data.phone).replace(/\D/g, '')
  if (lead.name && unnamed) patch.name = lead.name
  if (lead.email && !data.email) patch.email = lead.email
  if (lead.company && !data.company) patch.company = lead.company
  if (Object.keys(patch).length > 0) {
    const { error: updateError } = await db.from('contacts').update(patch).eq('id', id)
    if (updateError) throw new Error(updateError.message)
  }
  return id
}

function summary(lead: Lead): string {
  return [`${LEAD_KIND_NAMES[lead.kind]}: ${lead.product ?? '-'}`, lead.city, lead.message]
    .filter(Boolean)
    .join('\n')
}

/** The note and the deal reuse the lead's id, so a second pass can't add them twice. */
async function addNote(db: SupabaseClient, lead: Lead, contactId: string, userId: string): Promise<void> {
  const { error } = await db.from('contact_notes').insert({
    id: lead.id,
    account_id: lead.account_id,
    contact_id: contactId,
    user_id: userId,
    note_text: summary(lead),
  })
  if (error && !isUniqueViolation(error)) throw new Error(error.message)
}

/** An empty chat shows the enquiry in the inbox list. A chat with messages is left alone. */
async function showEnquiry(db: SupabaseClient, lead: Lead, conversationId: string): Promise<void> {
  const { error } = await db
    .from('conversations')
    .update({
      last_message_text: summary(lead).replace(/\n/g, ' · ').slice(0, 200),
      last_message_at: new Date().toISOString(),
    })
    .eq('id', conversationId)
    .is('last_message_at', null)
  if (error) throw new Error(error.message)
}

/** Gives the chat to the next salesperson. One who already has it keeps it. */
async function assign(
  db: SupabaseClient,
  lead: Lead,
  source: LeadSource,
  conversationId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('conversations')
    .select('assigned_agent_id')
    .eq('id', conversationId)
    .single()
  if (error) throw new Error(error.message)
  if (data.assigned_agent_id) return data.assigned_agent_id as string
  if (source.assign_user_ids.length === 0) return null

  const next = await nextInRotation(db, lead.account_id, `lead_source:${source.id}`, source.assign_user_ids)
  if (!next) return null
  const { error: updateError } = await db
    .from('conversations')
    .update({ assigned_agent_id: next })
    .eq('id', conversationId)
  if (updateError) throw new Error(updateError.message)
  return next
}

async function addDeal(
  db: SupabaseClient,
  lead: Lead,
  source: LeadSource,
  to: { contactId: string; conversationId: string; userId: string; assignee: string | null },
): Promise<void> {
  if (!source.pipeline_id || !source.stage_id) return
  // A repeat enquiry belongs to the deal that is already open.
  const { data: open, error: openError } = await db
    .from('deals')
    .select('id')
    .eq('account_id', lead.account_id)
    .eq('contact_id', to.contactId)
    .eq('pipeline_id', source.pipeline_id)
    .eq('status', 'open')
    .limit(1)
  if (openError) throw new Error(openError.message)
  if (open && open.length > 0) return

  const [account, profile] = await Promise.all([
    db.from('accounts').select('default_currency').eq('id', lead.account_id).maybeSingle(),
    to.assignee
      ? db.from('profiles').select('id').eq('user_id', to.assignee).eq('account_id', lead.account_id).maybeSingle()
      : { data: null },
  ])
  const { error } = await db.from('deals').insert({
    id: lead.id,
    account_id: lead.account_id,
    user_id: to.userId,
    pipeline_id: source.pipeline_id,
    stage_id: source.stage_id,
    contact_id: to.contactId,
    conversation_id: to.conversationId,
    assigned_to: profile.data?.id ?? null,
    title: [lead.name ?? `+${lead.phone}`, lead.product].filter(Boolean).join(' – '),
    value: 0,
    currency: account.data?.default_currency ?? 'USD',
    status: 'open',
  })
  if (error && !isUniqueViolation(error)) throw new Error(error.message)
}

/** Sends the one approved greeting, or records why not. */
async function reply(
  db: SupabaseClient,
  lead: Lead,
  source: LeadSource,
  to: { contactId: string; conversationId: string; userId: string },
): Promise<void> {
  const skip = (reason: string) => save(db, lead.id, { reply_status: 'skipped', reply_reason: reason })
  if (lead.reply_status === 'sending') {
    // An earlier pass stopped while sending; it may have reached the buyer.
    await save(db, lead.id, { reply_status: 'failed', reply_reason: 'interrupted' })
    return
  }
  if (lead.reply_status) return

  const blocked = replyBlock(lead, source, new Date())
  if (blocked) return skip(blocked)
  const { row: template, language } = await resolveTemplateRow(
    db,
    lead.account_id,
    source.template_name!,
    source.template_language,
  )
  if (!template || !replyTemplateFits(template)) return skip('no_template')

  const { data: refused, error } = await db.rpc('claim_lead_reply', { p_lead: lead.id })
  if (error) throw new Error(error.message)
  if (refused) return skip(refused as string)
  try {
    await engineSendTemplate({
      accountId: lead.account_id,
      ...to,
      templateName: source.template_name!,
      language,
      params: replyParams(lead, template.body_text),
    })
  } catch (err) {
    console.error(`[leads] reply to ${lead.id} failed:`, err)
    await save(db, lead.id, { reply_status: 'failed', reply_reason: 'send_failed', error: errorText(err) })
    return
  }
  await save(db, lead.id, { reply_status: 'sent', replied_at: new Date().toISOString() })
}
