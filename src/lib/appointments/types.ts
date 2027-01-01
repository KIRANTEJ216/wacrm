export type AppointmentStatus = 'booked' | 'completed' | 'cancelled' | 'no_show'

/** Opening hours per weekday, 0 is Sunday. A missing day is closed. Two ranges leave a break. */
export type Hours = Partial<Record<string, [string, string][]>>

export interface AppointmentSettings {
  is_enabled: boolean
  timezone: string
  hours: Hours
  closed_dates: string[]
  slot_minutes: number
  slot_capacity: number
  min_notice_minutes: number
  days_ahead: number
  keywords: string[]
  intro_message: string | null
  reminders_enabled: boolean
  reminder_hours: number[]
  template_name: string | null
  template_language: string | null
}

export interface AppointmentService {
  id: string
  name: string
  duration_minutes: number
  is_active: boolean
}

export interface Appointment {
  id: string
  account_id: string
  contact_id: string | null
  conversation_id: string | null
  service_id: string | null
  service_name: string
  starts_at: string
  ends_at: string
  status: AppointmentStatus
  source: 'chat' | 'staff'
  notes: string | null
  next_reminder_at: string | null
  last_error: string | null
  created_at: string
}

const OPEN: [string, string][] = [['10:00', '18:00']]

/** Used until an admin saves the settings. Nothing is sent to customers before that. */
export const DEFAULT_APPOINTMENT_SETTINGS: AppointmentSettings = {
  is_enabled: false,
  timezone: 'Asia/Kolkata',
  hours: { 1: OPEN, 2: OPEN, 3: OPEN, 4: OPEN, 5: OPEN, 6: OPEN },
  closed_dates: [],
  slot_minutes: 30,
  slot_capacity: 1,
  min_notice_minutes: 60,
  days_ahead: 14,
  keywords: ['appointment', 'book appointment', 'booking'],
  intro_message: null,
  reminders_enabled: true,
  reminder_hours: [24, 2],
  template_name: null,
  template_language: null,
}

export const APPOINTMENT_LIMITS = {
  /** A WhatsApp list has ten rows. */
  services: 10,
  serviceName: 60,
  closedDates: 100,
  keywords: 20,
  keyword: 40,
  intro: 500,
  notes: 500,
  reminders: 3,
  reminderHours: 168,
  daysAhead: 90,
  capacity: 100,
  noticeHours: 168,
} as const

/** Name, service, date, time. */
export const APPOINTMENT_TEMPLATE = { max: 4, min: 1 } as const
