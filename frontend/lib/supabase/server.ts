import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { supabaseConfig } from './config'

export interface PendingCookie {
  name: string
  value: string
  options: CookieOptions
}

export const RECOVERY_COOKIE_NAME = 'datapilot_recovery'

export function isRecoveryClaims(claims: Record<string, unknown> | null | undefined): boolean {
  const amr = claims?.amr
  if (!Array.isArray(amr)) return false
  return amr.some(entry => {
    if (typeof entry === 'string') return entry.toLowerCase() === 'recovery'
    return Boolean(entry && typeof entry === 'object' && 'method' in entry && entry.method === 'recovery')
  })
}

export function dedupeCookies(items: PendingCookie[]): PendingCookie[] {
  const latest = new Map<string, PendingCookie>()
  for (const item of items) {
    latest.set(item.name, item)
  }
  return [...latest.values()]
}

export async function createClient(pendingCookies?: PendingCookie[]) {
  const config = supabaseConfig()
  if (!config) return null
  const store = await cookies()
  return createServerClient(config.url, config.key, {
    cookies: {
      getAll() { return store.getAll() },
      setAll(items) {
        if (pendingCookies) pendingCookies.push(...items)
        try { items.forEach(({ name, value, options }) => store.set(name, value, options)) }
        catch { /* Server Components cannot write cookies; proxy refreshes them. */ }
      },
    },
  })
}

export async function authenticatedSession() {
  const client = await createClient()
  if (!client) return null
  try {
    const store = await cookies()
    const { data: claims, error } = await client.auth.getClaims()
    if (error || !claims?.claims?.sub) return null
    const { data: session } = await client.auth.getSession()
    if (!session.session?.access_token) return null
    const isRecovery =
      isRecoveryClaims(claims.claims as Record<string, unknown>)
      || store.getAll().some(item => item.name === RECOVERY_COOKIE_NAME && item.value === '1')
    return {
      token: session.session.access_token,
      userId: claims.claims.sub,
      email: typeof claims.claims.email === 'string' ? claims.claims.email : '',
      isRecovery,
    }
  } catch { return null }
}
