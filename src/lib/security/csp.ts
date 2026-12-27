/** Cloudflare Turnstile, loaded only when a CAPTCHA site key is set. */
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com'

function supabaseOrigins(url: string | undefined): string[] {
  try {
    const { origin } = new URL(url ?? '')
    return [origin, origin.replace(/^http/, 'ws')]
  } catch {
    return []
  }
}

export function createNonce(): string {
  return btoa(crypto.randomUUID())
}

/**
 * The enforced Content-Security-Policy. Inline scripts run only with this
 * request's nonce, which Next.js reads from the request header and adds to
 * its own scripts. That needs per-request rendering; the root layout reads
 * the nonce, so every page has it.
 */
export function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === 'development'
  const supabase = supabaseOrigins(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const captcha = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? [TURNSTILE_ORIGIN] : []

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': [
      "'self'",
      `'nonce-${nonce}'`,
      // Scripts we load may load more (Next.js chunks, Turnstile). Browsers
      // that know this ignore 'self', so an uploaded file can't be a script.
      "'strict-dynamic'",
      // The voice-note recorder's encoder is WebAssembly.
      "'wasm-unsafe-eval'",
      ...captcha,
      // React's development build uses eval for error stacks.
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    // Many components set inline style attributes, which a nonce can't cover.
    'style-src': ["'self'", "'unsafe-inline'"],
    // Avatars and template images may be any https address.
    'img-src': ["'self'", 'data:', 'blob:', 'https:', ...supabase.slice(0, 1)],
    'media-src': ["'self'", 'blob:', 'https:', ...supabase.slice(0, 1)],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", 'blob:', ...supabase, ...captcha],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': captcha.length > 0 ? captcha : ["'none'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ')
}
