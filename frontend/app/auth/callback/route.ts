import { NextRequest, NextResponse } from 'next/server'
import { getPublicOrigin } from '@/lib/http-origin'
import {
  createClient,
  dedupeCookies,
  isRecoveryClaims,
  RECOVERY_COOKIE_NAME,
  type PendingCookie,
} from '@/lib/supabase/server'

const ALLOWED_OTP_TYPES = new Set(['signup', 'recovery', 'email', 'email_change'] as const)
type AllowedOtpType = 'signup' | 'recovery' | 'email' | 'email_change'

function classifyCallbackError(
  error: { code?: string; name?: string; message?: string } | null | undefined,
  { isRecovery, queryErrorCode }: { isRecovery: boolean; queryErrorCode: string | null },
): string {
  const code = (error?.code || queryErrorCode || '').toLowerCase()
  const name = (error?.name || '').toLowerCase()
  const message = (error?.message || '').toLowerCase()

  if (code === 'otp_expired' || /expired|already.*(used|confirmed)/.test(message)) {
    return isRecovery ? 'recovery_expired' : 'expired'
  }
  if (
    code === 'pkce_code_verifier_not_found'
    || code === 'bad_code_verifier'
    || name.includes('pkce')
    || /code.?verifier/.test(message)
  ) {
    return isRecovery ? 'recovery_expired' : 'pkce'
  }
  return isRecovery ? 'recovery_expired' : 'confirmation'
}

function redirectWithCookies(url: URL, pendingCookies: PendingCookie[]) {
  const response = NextResponse.redirect(url)
  response.headers.set('Cache-Control', 'no-store')
  const items = typeof dedupeCookies === 'function' ? dedupeCookies(pendingCookies) : pendingCookies
  for (const { name, value, options } of items) {
    response.cookies.set(name, value, options)
  }
  return response
}

function recoveryCookie(value: '1' | '', baseUrl: URL): PendingCookie {
  return {
    name: RECOVERY_COOKIE_NAME,
    value,
    options: {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: baseUrl.protocol === 'https:',
      maxAge: value === '1' ? 3600 : 0,
    },
  }
}

async function detectRecoverySession(client: NonNullable<Awaited<ReturnType<typeof createClient>>>): Promise<boolean> {
  try {
    if (typeof client.auth.getClaims !== 'function') return false
    const { data, error } = await client.auth.getClaims()
    if (error || !data?.claims) return false
    return isRecoveryClaims(data.claims as Record<string, unknown>)
  } catch {
    return false
  }
}

async function clearVerificationCookies(
  request: NextRequest,
  client: NonNullable<Awaited<ReturnType<typeof createClient>>>,
  pendingCookies: PendingCookie[],
  baseUrl: URL,
): Promise<boolean> {
  let signOutOk = true
  if (typeof client.auth.signOut === 'function') {
    try {
      const result = await client.auth.signOut({ scope: 'local' })
      if (result?.error) signOutOk = false
    } catch {
      signOutOk = false
    }
  }
  // Never emit any non-empty auth/session cookie after email verification.
  const secured = baseUrl.protocol === 'https:'
  const clearedNames = new Set<string>()
  for (let i = 0; i < pendingCookies.length; i += 1) {
    const cookie = pendingCookies[i]
    if (cookie.value !== '') {
      clearedNames.add(cookie.name)
      pendingCookies[i] = {
        name: cookie.name,
        value: '',
        options: {
          ...cookie.options,
          path: cookie.options.path ?? '/',
          maxAge: 0,
          expires: new Date(0),
        },
      }
    }
  }
  for (const existing of request.cookies.getAll()) {
    if (
      existing.name.startsWith('sb-')
      && existing.name.includes('auth-token')
      && !clearedNames.has(existing.name)
    ) {
      pendingCookies.push({
        name: existing.name,
        value: '',
        options: { path: '/', sameSite: 'lax', secure: secured, maxAge: 0, expires: new Date(0) },
      })
    }
  }
  pendingCookies.push(recoveryCookie('', baseUrl))
  return signOutOk
}

export async function GET(request: NextRequest) {
  const pendingCookies: PendingCookie[] = []
  const client = await createClient(pendingCookies)
  const baseUrl = new URL(getPublicOrigin(request))
  if (!client) return NextResponse.redirect(new URL('/login?error=configuration', baseUrl))

  const params = request.nextUrl.searchParams
  const code = params.get('code')
  const tokenHash = params.get('token_hash')
  const type = params.get('type')
  const queryError = params.get('error')
  const queryErrorCode = params.get('error_code')
  const next = params.get('next') === '/auth/reset-password' ? '/auth/reset-password' : '/app'
  const isRecovery = next === '/auth/reset-password' || type === 'recovery'

  if (queryError || queryErrorCode) {
    const reason = classifyCallbackError(null, { isRecovery, queryErrorCode })
    const target = isRecovery ? `/forgot-password?error=${reason}` : `/login?error=${reason}`
    return redirectWithCookies(new URL(target, baseUrl), pendingCookies)
  }

  if (code) {
    const { error } = await client.auth.exchangeCodeForSession(code)
    if (!error) {
      const recoveryDetected = isRecovery || await detectRecoverySession(client)
      if (recoveryDetected) {
        pendingCookies.push(recoveryCookie('1', baseUrl))
        return redirectWithCookies(new URL('/auth/reset-password', baseUrl), pendingCookies)
      }
      // Require explicit sign-in after email verification instead of auto-entering /app.
      const cleared = await clearVerificationCookies(request, client, pendingCookies, baseUrl)
      return redirectWithCookies(
        new URL(cleared ? '/login?verified=1' : '/login?error=confirmation', baseUrl),
        pendingCookies,
      )
    }
    const reason = classifyCallbackError(error, { isRecovery, queryErrorCode })
    const target = isRecovery ? `/forgot-password?error=${reason}` : `/login?error=${reason}`
    return redirectWithCookies(new URL(target, baseUrl), pendingCookies)
  }

  if (tokenHash && type && ALLOWED_OTP_TYPES.has(type as AllowedOtpType)) {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: type as AllowedOtpType })
    if (!error) {
      if (type === 'recovery' || await detectRecoverySession(client)) {
        pendingCookies.push(recoveryCookie('1', baseUrl))
        return redirectWithCookies(new URL('/auth/reset-password', baseUrl), pendingCookies)
      }
      // Require explicit sign-in after email verification instead of auto-entering /app.
      const cleared = await clearVerificationCookies(request, client, pendingCookies, baseUrl)
      return redirectWithCookies(
        new URL(cleared ? '/login?verified=1' : '/login?error=confirmation', baseUrl),
        pendingCookies,
      )
    }
    const reason = classifyCallbackError(error, { isRecovery, queryErrorCode })
    const target = isRecovery ? `/forgot-password?error=${reason}` : `/login?error=${reason}`
    return redirectWithCookies(new URL(target, baseUrl), pendingCookies)
  }

  const target = isRecovery ? '/forgot-password?error=recovery_expired' : '/login?error=confirmation'
  return redirectWithCookies(new URL(target, baseUrl), pendingCookies)
}
