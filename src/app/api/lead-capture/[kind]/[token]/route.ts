import { after } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { saveLeads } from '@/lib/leads/intake'
import { parseLeads } from '@/lib/leads/parse'
import { processLeads } from '@/lib/leads/process'
import { isLeadKind, type LeadSource } from '@/lib/leads/types'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

// The private link IndiaMART and JustDial send leads to. The token in the
// address is the only proof of who is calling: neither site signs requests.
//
// A lead is stored before we answer, and everything else happens after.
// IndiaMART sends a refused lead again, and stops sending after 48 hours of
// refusals, so only a lead we could not store gets an error.

export const maxDuration = 60

const MAX_BODY_BYTES = 256 * 1024
type Context = { params: Promise<{ kind: string; token: string }> }

/** JustDial integrations answer with this word; IndiaMART only needs the 200. */
const received = () => new Response('RECEIVED', { headers: { 'cache-control': 'no-store' } })

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await readCappedBody(request, MAX_BODY_BYTES)
  if (text === null) return null
  try {
    const json: unknown = JSON.parse(text)
    return json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  } catch {
    return Object.fromEntries(new URLSearchParams(text))
  }
}

async function receive(request: Request, context: Context): Promise<Response> {
  const { kind, token } = await context.params
  if (!isLeadKind(kind) || !/^[\w-]{20,100}$/.test(token)) return new Response('INVALID', { status: 404 })

  const { data, error } = await supabaseAdmin()
    .from('lead_sources')
    .select('id, account_id, kind')
    .eq('kind', kind)
    .eq('token', token)
    .maybeSingle()
  if (error) {
    console.error('[leads] source lookup failed:', error)
    return new Response('ERROR', { status: 500 })
  }
  if (!data) return new Response('INVALID', { status: 404 })
  const source = data as Pick<LeadSource, 'id' | 'account_id' | 'kind'>

  const limit = checkRateLimit(`lead-capture:${source.id}`, RATE_LIMITS.leadCapture)
  if (!limit.success) return rateLimitResponse(limit)

  const query = Object.fromEntries(new URL(request.url).searchParams)
  const body = request.method === 'POST' ? await readBody(request) : {}
  if (!body) return new Response('ERROR', { status: 413 })
  const leads = parseLeads(kind, { ...query, ...body })
  // The names only: the values are a buyer's details.
  if (leads.length === 0) console.warn(`[leads] ${kind} request without a lead; fields:`, Object.keys({ ...query, ...body }))

  try {
    const ids = await saveLeads(source, leads)
    if (ids.length > 0) after(() => processLeads(ids))
  } catch (err) {
    console.error('[leads] saving failed:', err)
    return new Response('ERROR', { status: 500 })
  }
  return received()
}

export const GET = receive
export const POST = receive
