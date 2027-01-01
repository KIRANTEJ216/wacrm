import { NextResponse } from 'next/server'
import { getCurrentAccount } from '@/lib/auth/account'
import { loadAppointmentSettings, loadBooked, loadServices } from '@/lib/appointments/book'
import { AppointmentError, appointmentErrorResponse } from '@/lib/appointments/error'
import { freeSlots } from '@/lib/appointments/slots'

/** GET /api/appointments/slots?service=ID&date=YYYY-MM-DD&replaces=ID — any member. */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const query = new URL(request.url).searchParams
    const date = query.get('date') ?? ''
    const noon = new Date(`${date}T12:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(noon.getTime())) throw new AppointmentError('invalid')
    const service = (await loadServices(supabase, accountId)).find((s) => s.id === query.get('service'))
    if (!service) throw new AppointmentError('serviceGone', 404)
    const slots = freeSlots(await loadAppointmentSettings(supabase, accountId), {
      date,
      duration: service.duration_minutes,
      booked: await loadBooked(supabase, accountId, noon, 0),
      now: new Date(),
      byStaff: true,
      ignore: query.get('replaces'),
    })
    return NextResponse.json({ slots: slots.map((s) => s.toISOString()) })
  } catch (err) {
    return appointmentErrorResponse(err)
  }
}
