import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { getT } from '@/lib/i18n/translate'
import { mediaProxyUrl } from '@/lib/storage/media-ref'
import { sendCustomerMessage } from '@/lib/whatsapp/customer-message'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import { formatMoney } from './calc'
import { BillingError } from './error'
import { pdfName, renderPdf } from './pdf'
import { DEFAULT_BILLING_SETTINGS, type BillingDocument, type BillingSettings, type Party } from './types'
import type { NewDocument } from './validate'

const t = getT('Billing.messages')
const BUCKET = 'chat-media'

export async function loadBillingSettings(db: SupabaseClient, accountId: string): Promise<BillingSettings> {
  const { data, error } = await db.from('billing_settings').select('*').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return DEFAULT_BILLING_SETTINGS
  // Postgres returns TIME as HH:MM:SS; the form and validator use HH:MM.
  return { ...(data as BillingSettings), reminder_time: data.reminder_time.slice(0, 5) }
}

async function belongs(db: SupabaseClient, table: string, accountId: string, id: string): Promise<boolean> {
  const { data, error } = await db.from(table).select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(error.message)
  return Boolean(data)
}

export async function createDocument(
  db: SupabaseClient,
  account: { id: string; name: string },
  userId: string,
  doc: NewDocument,
): Promise<BillingDocument> {
  if (!(await belongs(db, 'contacts', account.id, doc.contact_id))) throw new BillingError('contactRequired')
  if (doc.deal_id && !(await belongs(db, 'deals', account.id, doc.deal_id))) throw new BillingError('invalid')
  if (doc.source_document_id) {
    const source = await loadDocument(db, account.id, doc.source_document_id)
    if (source?.kind !== 'quotation' || source.status === 'cancelled') throw new BillingError('changed', 409)
  }

  const settings = await loadBillingSettings(db, account.id)
  const seller: Party = {
    name: settings.business_name || account.name,
    address: settings.address ?? '',
    phone: settings.phone ?? '',
    email: settings.email ?? '',
    gstin: settings.gstin ?? '',
  }
  const prefix = doc.kind === 'invoice' ? settings.invoice_prefix : settings.quotation_prefix
  const { data, error } = await db.rpc('create_billing_document', {
    p_account: account.id,
    p_user: userId,
    p_doc: { ...doc, seller, prefix },
  })
  if (error?.code === '23505') throw new BillingError('alreadyInvoiced', 409)
  if (error) throw new Error(error.message)
  return data as BillingDocument
}

export async function loadDocument(db: SupabaseClient, accountId: string, id: string): Promise<BillingDocument | null> {
  const { data, error } = await db
    .from('billing_documents')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data as BillingDocument | null
}

export async function conversationOf(db: SupabaseClient, accountId: string, contactId: string): Promise<string> {
  const owner = await resolveAuditUserId(db, accountId)
  return (await findOrCreateConversationRow(db, accountId, contactId, owner)).id
}

/** Sends the PDF on WhatsApp. `db` is the service role client. */
export async function sendDocument(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const doc = await loadDocument(db, accountId, id)
  if (!doc || doc.status === 'cancelled') throw new BillingError('changed', 409)
  if (!doc.contact_id) throw new BillingError('contactGone', 409)

  const settings = await loadBillingSettings(db, accountId)
  const conversationId = await conversationOf(db, accountId, doc.contact_id)
  // The random part keeps the address from being guessed from the number.
  const path = `account-${accountId}/billing/${randomUUID()}.pdf`
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, await renderPdf(doc), { contentType: 'application/pdf', cacheControl: '3600' })
  if (error) throw new Error(error.message)

  const total = formatMoney(Number(doc.total), doc.currency)
  const discard = () => db.storage.from(BUCKET).remove([path])
  const result = await sendCustomerMessage({
    accountId,
    contactId: doc.contact_id,
    conversationId,
    text: t(doc.kind, { name: doc.customer.name, number: doc.number, total }),
    document: { url: mediaProxyUrl(BUCKET, path), fileName: pdfName(doc.number) },
    template: {
      name: settings.document_template_name,
      language: settings.document_template_language,
      values: [doc.customer.name, doc.number, total],
    },
  }).catch(async (err) => {
    await discard()
    throw new BillingError('sendFailed', 502, err instanceof Error ? err.message : String(err))
  })
  if (result === 'no_template') {
    await discard()
    throw new BillingError('documentWindowClosed', 409)
  }
  const now = new Date().toISOString()
  await db.from('billing_documents').update({ sent_at: now, updated_at: now }).eq('id', doc.id)
}
