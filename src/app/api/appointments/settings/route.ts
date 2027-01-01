import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadAppointmentSettings, loadServices } from '@/lib/appointments/book'
import { AppointmentError, appointmentErrorResponse } from '@/lib/appointments/error'
import { APPOINTMENT_TEMPLATE } from '@/lib/appointments/types'
import { parseAppointmentSettings } from '@/lib/appointments/validate'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import { utilityTemplateFits } from '@/lib/whatsapp/utility-template'

/** GET /api/appointments/settings — any member. */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const [settings, services] = await Promise.all([
      loadAppointmentSettings(supabase, accountId),
      loadServices(supabase, accountId),
    ])
    return NextResponse.json({ settings, services })
  } catch (err) {
    return appointmentErrorResponse(err)
  }
}

/** PUT /api/appointments/settings — admin+. Body: the settings plus the whole list of services. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`admin:appointments:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const parsed = parseAppointmentSettings(await request.json().catch(() => null))
    if (!parsed.ok) throw new AppointmentError(parsed.error)
    const { settings, services } = parsed.value
    if (settings.template_name) {
      const { row } = await resolveTemplateRow(supabase, accountId, settings.template_name, settings.template_language)
      if (!row || !utilityTemplateFits(row, APPOINTMENT_TEMPLATE)) throw new AppointmentError('template')
    }

    const db = supabaseAdmin()
    // An id from another account becomes a new row instead of taking theirs over.
    const mine = new Set((await loadServices(db, accountId)).map((s) => s.id))
    const rows = services.map((s, position) => ({
      id: s.id && mine.has(s.id) ? s.id : crypto.randomUUID(),
      account_id: accountId,
      name: s.name,
      duration_minutes: s.duration_minutes,
      is_active: s.is_active,
      position,
    }))
    const removed = [...mine].filter((id) => !rows.some((r) => r.id === id))
    if (rows.length > 0) {
      const { error } = await db.from('appointment_services').upsert(rows)
      if (error) throw new Error(error.message)
    }
    if (removed.length > 0) {
      const { error } = await db.from('appointment_services').delete().eq('account_id', accountId).in('id', removed)
      if (error) throw new Error(error.message)
    }
    const saved = await db
      .from('appointment_settings')
      .upsert({ account_id: accountId, ...settings, updated_at: new Date().toISOString() })
    if (saved.error) throw new Error(saved.error.message)
    const { error } = await db.rpc('reschedule_appointment_reminders', { p_account: accountId })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return appointmentErrorResponse(err)
  }
}
