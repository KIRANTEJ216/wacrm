import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { sendAppointmentReminders } from '@/lib/appointments/book'
import { checkPendingPayments, sendPaymentReminders } from '@/lib/billing/payments'
import { dispatchDueFollowUps, sendDueReports } from '@/lib/follow-ups/dispatch'
import { processUnfinishedLeads } from '@/lib/leads/process'
import { sendScheduledBroadcasts } from '@/lib/whatsapp/broadcast-schedule'

export const maxDuration = 60

function authorized(request: Request, expected: string): boolean {
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? '')
  const secret = Buffer.from(expected)
  return supplied.length === secret.length && timingSafeEqual(supplied, secret)
}

/**
 * Sends due follow-ups, owner reports, scheduled broadcasts, payment and
 * appointment reminders, looks for payments, reminds salespeople, and finishes leads that
 * were interrupted. Call it every minute with the same `x-cron-secret` as the
 * automations cron.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  if (!authorized(request, expected)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Independent jobs: one failing must not stop the others.
  const [messages, reports, leads, broadcasts, payments, paymentReminders, appointments] = await Promise.allSettled([
    dispatchDueFollowUps(),
    sendDueReports(),
    processUnfinishedLeads(),
    sendScheduledBroadcasts(),
    checkPendingPayments(),
    sendPaymentReminders(),
    sendAppointmentReminders(),
  ])
  const reminders = await supabaseAdmin().rpc('remind_due_follow_ups')

  const errors = [messages, reports, leads, broadcasts, payments, paymentReminders, appointments].flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))
  if (reminders.error) errors.push(reminders.error.message)
  if (errors.length > 0) console.error('[follow-ups] cron errors:', errors)

  return NextResponse.json(
    {
      ...(messages.status === 'fulfilled' ? messages.value : {}),
      reports: reports.status === 'fulfilled' ? reports.value : 0,
      reminders: reminders.data ?? 0,
      leads: leads.status === 'fulfilled' ? leads.value : 0,
      broadcasts: broadcasts.status === 'fulfilled' ? broadcasts.value : 0,
      payments: payments.status === 'fulfilled' ? payments.value : 0,
      paymentReminders: paymentReminders.status === 'fulfilled' ? paymentReminders.value : 0,
      appointments: appointments.status === 'fulfilled' ? appointments.value : 0,
      ...(errors.length > 0 ? { errors } : {}),
    },
    { status: errors.length > 0 ? 500 : 200 },
  )
}
