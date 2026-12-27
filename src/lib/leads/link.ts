import { randomBytes } from 'node:crypto'
import { getBaseUrl } from '@/lib/site-url'
import type { LeadKind } from './types'

export function newCaptureToken(): string {
  return randomBytes(24).toString('base64url')
}

/** The private link for a source, or null when the server can't tell its own address. */
export function captureLink(request: Request, kind: LeadKind, token: string): string | null {
  const base = getBaseUrl(request)
  return base ? `${base}/api/lead-capture/${kind}/${token}` : null
}
