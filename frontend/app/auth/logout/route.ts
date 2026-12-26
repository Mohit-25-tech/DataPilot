import { NextResponse } from 'next/server'
import { getPublicOrigin } from '@/lib/http-origin'
import { createClient, type PendingCookie } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const pendingCookies: PendingCookie[] = []
  const client = await createClient(pendingCookies)
  if (client) await client.auth.signOut()
  const response = NextResponse.redirect(new URL('/', getPublicOrigin(request)), { status: 303 })
  response.headers.set('Cache-Control', 'no-store')
  for (const { name, value, options } of pendingCookies) {
    response.cookies.set(name, value, options)
  }
  return response
}
