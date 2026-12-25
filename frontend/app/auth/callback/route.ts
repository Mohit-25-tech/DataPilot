import { NextRequest, NextResponse } from 'next/server'
import { createClient, type PendingCookie } from '@/lib/supabase/server'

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
  for (const { name, value, options } of pendingCookies) {
    response.cookies.set(name, value, options)
  }
  return response
}

function publicBaseUrl(request: NextRequest): string {
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  if (fwdHost && fwdProto && (fwdProto === 'http' || fwdProto === 'https') && /^[A-Za-z0-9.:-]+$/.test(fwdHost)) {
    return `${fwdProto}://${fwdHost}`
  }
  return request.url
}

export async function GET(request: NextRequest) {
  const pendingCookies: PendingCookie[] = []
  const client = await createClient(pendingCookies)
  const baseUrl = publicBaseUrl(request)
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
    return redirectWithCookies(new URL(`/login?error=${reason}`, baseUrl), pendingCookies)
  }

  if (code) {
    const { error } = await client.auth.exchangeCodeForSession(code)
    if (!error) return redirectWithCookies(new URL(next, baseUrl), pendingCookies)
    const reason = classifyCallbackError(error, { isRecovery, queryErrorCode })
    return redirectWithCookies(new URL(`/login?error=${reason}`, baseUrl), pendingCookies)
  }

  if (tokenHash && type && ALLOWED_OTP_TYPES.has(type as AllowedOtpType)) {
    const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: type as AllowedOtpType })
    if (!error) {
      return redirectWithCookies(
        new URL(type === 'recovery' ? '/auth/reset-password' : next, baseUrl),
        pendingCookies,
      )
    }
    const reason = classifyCallbackError(error, { isRecovery, queryErrorCode })
    return redirectWithCookies(new URL(`/login?error=${reason}`, baseUrl), pendingCookies)
  }

  return redirectWithCookies(
    new URL(`/login?error=${isRecovery ? 'recovery_expired' : 'confirmation'}`, baseUrl),
    pendingCookies,
  )
}
