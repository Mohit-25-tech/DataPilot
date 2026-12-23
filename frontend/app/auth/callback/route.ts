import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const client = await createClient()
  if (!client) return NextResponse.redirect(new URL('/login?error=configuration', request.url))
  const code = request.nextUrl.searchParams.get('code')
  const tokenHash = request.nextUrl.searchParams.get('token_hash')
  const type = request.nextUrl.searchParams.get('type')
  const next = request.nextUrl.searchParams.get('next') === '/auth/reset-password' ? '/auth/reset-password' : '/app'
  if (code) {
    const { error } = await client.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(next, request.url))
  } else if (tokenHash && (type === 'signup' || type === 'recovery' || type === 'email')) {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type })
    if (!error) return NextResponse.redirect(new URL(type === 'recovery' ? '/auth/reset-password' : next, request.url))
  }
  return NextResponse.redirect(new URL('/login?error=confirmation', request.url))
}
