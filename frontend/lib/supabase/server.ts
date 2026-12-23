import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { supabaseConfig } from './config'

export async function createClient() {
  const config = supabaseConfig()
  if (!config) return null
  const store = await cookies()
  return createServerClient(config.url, config.key, {
    cookies: {
      getAll() { return store.getAll() },
      setAll(items) {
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
    const { data: claims, error } = await client.auth.getClaims()
    if (error || !claims?.claims?.sub) return null
    const { data: session } = await client.auth.getSession()
    return session.session?.access_token
      ? { token: session.session.access_token, userId: claims.claims.sub, email: typeof claims.claims.email === 'string' ? claims.claims.email : '' }
      : null
  } catch { return null }
}
