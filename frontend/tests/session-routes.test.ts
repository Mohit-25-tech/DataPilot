import { beforeEach, expect, it, vi } from 'vitest'

const { exchangeCodeForSession, verifyOtp, signOut, createClient } = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn(), createClient: vi.fn(),
}))
vi.mock('@/lib/supabase/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/supabase/server')>()
  return { ...actual, createClient }
})

import { GET as callback } from '@/app/auth/callback/route'
import { POST as logout } from '@/app/auth/logout/route'
import { NextRequest } from 'next/server'

beforeEach(() => {
  vi.clearAllMocks()
  exchangeCodeForSession.mockResolvedValue({ error: null })
  verifyOtp.mockResolvedValue({ error: null })
  signOut.mockResolvedValue({ error: null })
  createClient.mockResolvedValue({ auth: { exchangeCodeForSession, verifyOtp, signOut } })
})

it('exchanges an email-confirmation code, clears auto-session, and redirects to login?verified=1', async () => {
  const response = await callback(new NextRequest('http://localhost:3001/auth/callback?code=valid'))
  expect(exchangeCodeForSession).toHaveBeenCalledWith('valid')
  expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
  expect(response.headers.get('location')).toBe('http://localhost:3001/login?verified=1')
  expect(response.headers.get('cache-control')).toBe('no-store')
})

it('routes a recovery token to password update without accepting an external redirect', async () => {
  const response = await callback(new NextRequest('http://localhost:3001/auth/callback?token_hash=valid&type=recovery&next=https://example.invalid'))
  expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'valid', type: 'recovery' })
  expect(response.headers.get('location')).toBe('http://localhost:3001/auth/reset-password')
})

it('deduplicates cookies so verification signOut deletions override earlier session cookies', async () => {
  createClient.mockImplementationOnce(async (pendingCookies?: Array<{ name: string; value: string; options: Record<string, unknown> }>) => {
    pendingCookies?.push({ name: 'sb-test-auth', value: 'cookie-val', options: { path: '/', httpOnly: true } })
    signOut.mockImplementationOnce(async () => {
      pendingCookies?.push({ name: 'sb-test-auth', value: '', options: { path: '/', httpOnly: true, maxAge: 0 } })
      return { error: null }
    })
    return { auth: { exchangeCodeForSession, verifyOtp, signOut } }
  })
  const response = await callback(new NextRequest('http://localhost:3001/auth/callback?code=valid'))
  expect(response.headers.get('location')).toBe('http://localhost:3001/login?verified=1')
  expect(response.headers.get('set-cookie')).toContain('sb-test-auth=;')
  expect(response.headers.get('set-cookie')).not.toContain('cookie-val')
})

it('distinguishes expired, pkce, recovery, and generic confirmation callback failures', async () => {
  const expiredQuery = await callback(new NextRequest('http://localhost:3001/auth/callback?error=access_denied&error_code=otp_expired'))
  expect(expiredQuery.headers.get('location')).toBe('http://localhost:3001/login?error=expired')

  exchangeCodeForSession.mockResolvedValueOnce({ error: { code: 'pkce_code_verifier_not_found', message: 'PKCE code verifier not found in storage.' } })
  const pkce = await callback(new NextRequest('http://localhost:3001/auth/callback?code=abc'))
  expect(pkce.headers.get('location')).toBe('http://localhost:3001/login?error=pkce')

  exchangeCodeForSession.mockResolvedValueOnce({ error: { code: 'otp_expired', message: 'expired' } })
  const recovery = await callback(new NextRequest('http://localhost:3001/auth/callback?code=abc&next=/auth/reset-password'))
  expect(recovery.headers.get('location')).toBe('http://localhost:3001/forgot-password?error=recovery_expired')

  const missing = await callback(new NextRequest('http://localhost:3001/auth/callback'))
  expect(missing.headers.get('location')).toBe('http://localhost:3001/login?error=confirmation')
})

it('ends the cookie session on logout', async () => {
  const response = await logout(new Request('http://localhost:3001/auth/logout', { method: 'POST' }))
  expect(signOut).toHaveBeenCalledOnce()
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe('http://localhost:3001/')
})

it('uses forwarded HTTPS origin headers on auth callback behind a reverse proxy', async () => {
  const response = await callback(new NextRequest('http://0.0.0.0:3001/auth/callback?code=valid', {
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.example.com',
    },
  }))
  expect(response.headers.get('location')).toBe('https://app.example.com/login?verified=1')
})

it('redirects logout to public HTTPS origin (never 0.0.0.0:3001), sets no-store, and clears auth cookies', async () => {
  createClient.mockImplementationOnce(async (pendingCookies?: Array<{ name: string; value: string; options: Record<string, unknown> }>) => {
    pendingCookies?.push({ name: 'sb-test-auth', value: '', options: { path: '/', maxAge: 0 } })
    return { auth: { exchangeCodeForSession, verifyOtp, signOut } }
  })
  const response = await logout(new Request('https://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'datapilot-ai.duckdns.org',
      host: '0.0.0.0:3001',
    },
  }))
  expect(signOut).toHaveBeenCalledOnce()
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('set-cookie')).toContain('sb-test-auth=')
})

it('rejects malformed or wildcard forwarded host headers on logout', async () => {
  const response = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.example/steal@foo',
      host: 'datapilot-ai.duckdns.org',
    },
  }))
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')

  const wildcardOnly = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': '0.0.0.0:3001',
      host: 'localhost:3001',
    },
  }))
  expect(wildcardOnly.headers.get('location')).toBe('https://localhost:3001/')

  const commaSpoof = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.example, datapilot-ai.duckdns.org',
      host: 'datapilot-ai.duckdns.org',
    },
  }))
  expect(commaSpoof.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')

  const mismatchSpoof = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.example',
      host: 'datapilot-ai.duckdns.org',
    },
  }))
  expect(mismatchSpoof.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')
})

it('rejects cross-origin logout and falls back to local signOut when remote revocation fails', async () => {
  const crossOrigin = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'datapilot-ai.duckdns.org',
    },
  }))
  expect(crossOrigin.status).toBe(403)
  expect(signOut).not.toHaveBeenCalled()

  signOut
    .mockResolvedValueOnce({ error: { message: 'upstream unavailable' } })
    .mockResolvedValueOnce({ error: null })
  createClient.mockImplementationOnce(async (pendingCookies?: Array<{ name: string; value: string; options: Record<string, unknown> }>) => {
    pendingCookies?.push({ name: 'sb-test-auth', value: '', options: { path: '/', maxAge: 0 } })
    return { auth: { exchangeCodeForSession, verifyOtp, signOut } }
  })
  const fallback = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      origin: 'https://datapilot-ai.duckdns.org',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'datapilot-ai.duckdns.org',
    },
  }))
  expect(signOut).toHaveBeenNthCalledWith(1)
  expect(signOut).toHaveBeenNthCalledWith(2, { scope: 'local' })
  expect(fallback.status).toBe(303)
  expect(fallback.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')
  expect(fallback.headers.get('set-cookie')).toContain('sb-test-auth=')
})

it('returns 500 instead of 303 when both global and local signOut fail or throw', async () => {
  signOut
    .mockResolvedValueOnce({ error: { message: 'global failed' } })
    .mockResolvedValueOnce({ error: { message: 'local failed' } })
  const bothFailed = await logout(new Request('http://0.0.0.0:3001/auth/logout', {
    method: 'POST',
    headers: {
      origin: 'https://datapilot-ai.duckdns.org',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'datapilot-ai.duckdns.org',
    },
  }))
  expect(bothFailed.status).toBe(500)
  expect(bothFailed.headers.get('location')).toBeNull()
  expect(bothFailed.headers.get('cache-control')).toBe('no-store')

  signOut.mockRejectedValueOnce(new Error('unexpected failure'))
  const threw = await logout(new Request('http://localhost:3001/auth/logout', {
    method: 'POST',
    headers: { origin: 'http://localhost:3001' },
  }))
  expect(threw.status).toBe(500)
  expect(threw.headers.get('location')).toBeNull()
  expect(threw.headers.get('cache-control')).toBe('no-store')
})
