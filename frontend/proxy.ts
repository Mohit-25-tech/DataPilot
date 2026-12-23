import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { supabaseConfig } from './lib/supabase/config'

export async function proxy(request: NextRequest) {
  const config = supabaseConfig()
  if (!config) return NextResponse.next({ request })
  let response = NextResponse.next({ request })
  const client = createServerClient(config.url, config.key, {
    cookies: {
      getAll() { return request.cookies.getAll() },
      setAll(items) {
        items.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        items.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  await client.auth.getClaims()
  return response
}

export const config = { matcher: ['/app/:path*', '/login', '/signup', '/auth/:path*', '/api/:path*'] }
