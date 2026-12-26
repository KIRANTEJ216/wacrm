import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ inserts: 0 }))

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(async () => ({
    userId: 'user-1',
    accountId: 'acc-1',
    supabase: {
      from: () => ({
        insert: () => {
          h.inserts++
          return {
            select: () => ({
              single: async () => ({ data: { id: 'inv-1' }, error: null }),
            }),
          }
        },
      }),
    },
  })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'auth' }, { status: 401 })),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({ error: 'limited' }, { status: 429 }),
  RATE_LIMITS: { adminAction: { limit: 30, windowMs: 60_000 } },
}))

import { POST } from './route'

function invite(headers: Record<string, string>) {
  return POST(
    new Request('http://localhost/api/account/invitations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: 'agent' }),
    }),
  )
}

beforeEach(() => {
  h.inserts = 0
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '')
  vi.stubEnv('ALLOWED_INVITE_HOSTS', '')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/account/invitations link host', () => {
  it('uses NEXT_PUBLIC_SITE_URL when it is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://crm.example.com/')
    const res = await invite({ host: 'other.example' })
    expect(res.status).toBe(201)
    expect((await res.json()).url).toMatch(/^https:\/\/crm\.example\.com\/join\//)
  })

  it('uses the host the request came in on otherwise', async () => {
    const res = await invite({ 'x-forwarded-host': 'crm.example.com' })
    expect((await res.json()).url).toMatch(/^https:\/\/crm\.example\.com\/join\//)
  })

  it.each([
    ['the host is not on the allow-list', { host: 'phishing.example' }],
    ['there is no host at all', {}],
  ])('creates no invite and no link when %s', async (_name, headers) => {
    vi.stubEnv('ALLOWED_INVITE_HOSTS', 'crm.example.com')
    const res = await invite(headers)
    expect(res.status).toBe(400)
    expect(await res.json()).not.toHaveProperty('url')
    expect(h.inserts).toBe(0)
  })
})
