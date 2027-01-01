import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getT } from '@/lib/i18n/translate'

const t = getT('Appointments.errors')

/** `code` is a key under `Appointments.errors` in the message files. */
export class AppointmentError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code)
  }
}

export function appointmentErrorResponse(err: unknown): NextResponse {
  if (!(err instanceof AppointmentError)) return toErrorResponse(err)
  return NextResponse.json({ error: t(err.code) }, { status: err.status })
}
