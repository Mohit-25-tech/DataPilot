import { NextResponse } from 'next/server'
import { getPublicOrigin } from '@/lib/http-origin'
import { createClient, dedupeCookies, RECOVERY_COOKIE_NAME, type PendingCookie } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const publicOrigin = getPublicOrigin(request)
  const origin = request.headers.get('origin')
  if (origin && origin !== publicOrigin) {
    return NextResponse.json({ detail: { message: 'Cross-origin request rejected.' } }, { status: 403 })
  }
  const pendingCookies: PendingCookie[] = []
  const client = await createClient(pendingCookies)
  if (client) {
    try {
      const { error } = await client.auth.signOut()
      if (error) {
        // Ensure local session cookies are still cleared when remote revocation fails.
        const { error: localError } = await client.auth.signOut({ scope: 'local' })
        if (localError) {
          return NextResponse.json(
            { detail: { message: 'Could not sign out right now. Please try again.' } },
            { status: 500, headers: { 'Cache-Control': 'no-store' } },
          )
        }
      }
    } catch {
      return NextResponse.json(
        { detail: { message: 'Could not sign out right now. Please try again.' } },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  }
  const originUrl = new URL(publicOrigin)
  pendingCookies.push({
    name: RECOVERY_COOKIE_NAME,
    value: '',
    options: {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: originUrl.protocol === 'https:',
      maxAge: 0,
    },
  })
  const response = NextResponse.redirect(new URL('/', originUrl), { status: 303 })
  response.headers.set('Cache-Control', 'no-store')
  const items = typeof dedupeCookies === 'function' ? dedupeCookies(pendingCookies) : pendingCookies
  for (const { name, value, options } of items) {
    response.cookies.set(name, value, options)
  }
  return response
}
