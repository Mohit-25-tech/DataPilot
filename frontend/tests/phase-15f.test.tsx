import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { NextRequest } from 'next/server'
import { Providers, LAST_USER_KEY, ACTIVE_CONN_KEY, SESSION_KEY } from '@/components/providers'
import { Overview } from '@/components/overview'
import { AppShell } from '@/components/app-shell'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ApiError } from '@/lib/api'

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn(),
  getClaims: vi.fn(),
  signOut: vi.fn(),
  createClient: vi.fn(),
  authenticatedSession: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT:${url}`) }),
  dbHealth: vi.fn(),
  tables: vi.fn(),
  history: vi.fn(),
  savedQueries: vi.fn(),
  dashboards: vi.fn(),
  connections: vi.fn(),
  account: vi.fn(),
  health: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  usePathname: () => '/app',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  redirect: (url: string) => mocks.redirect(url),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))
vi.mock('@/lib/supabase/server', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/supabase/server')>()
  return {
    ...actual,
    createClient: mocks.createClient,
    authenticatedSession: mocks.authenticatedSession,
  }
})
vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      databaseHealth: mocks.dbHealth,
      tables: mocks.tables,
      history: mocks.history,
      savedQueries: mocks.savedQueries,
      dashboards: mocks.dashboards,
      connections: mocks.connections,
      account: mocks.account,
      health: mocks.health,
    },
  }
})

import { GET as callback } from '@/app/auth/callback/route'
import { POST as logout } from '@/app/auth/logout/route'
import { GET as backendGet } from '@/app/api/backend/[...path]/route'
import { GET as metricsGet } from '@/app/api/dashboard/metrics/route'
import { GET as evaluationGet } from '@/app/api/dashboard/evaluation/route'
import DashboardLayout from '@/app/app/layout'
import LoginPage from '@/app/login/page'
import ResetPasswordPage from '@/app/auth/reset-password/page'
import { isRecoveryClaims } from '@/lib/supabase/server'

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  mocks.exchangeCodeForSession.mockResolvedValue({ error: null })
  mocks.verifyOtp.mockResolvedValue({ error: null })
  mocks.getClaims.mockResolvedValue({ data: { claims: {} }, error: null })
  mocks.signOut.mockResolvedValue({ error: null })
  mocks.createClient.mockResolvedValue({
    auth: {
      exchangeCodeForSession: mocks.exchangeCodeForSession,
      verifyOtp: mocks.verifyOtp,
      getClaims: mocks.getClaims,
      signOut: mocks.signOut,
    },
  })
  mocks.authenticatedSession.mockResolvedValue(null)
  mocks.health.mockResolvedValue({ status: 'ok' })
  mocks.account.mockResolvedValue({ id: 'u1', email: 'a@example.com', display_name: 'Alice', theme: 'dark' })
  mocks.connections.mockResolvedValue([{
    id: 'demo', name: 'Chinook Demo', db_type: 'sqlite', host: null, port: null,
    database_name: 'chinook', username: null, tls_mode: null, allowed_schemas: [],
    allowed_tables: [], credential_version: 0, last_status: 'connected', last_tested_at: null, is_demo: true,
  }])
})

describe('Phase 15F Authentication Finalization', () => {
  it('detects Supabase recovery amr claims safely', () => {
    expect(isRecoveryClaims({ amr: [{ method: 'recovery', timestamp: 123 }] })).toBe(true)
    expect(isRecoveryClaims({ amr: ['recovery'] })).toBe(true)
    expect(isRecoveryClaims({ amr: [{ method: 'password', timestamp: 123 }] })).toBe(false)
    expect(isRecoveryClaims(undefined)).toBe(false)
  })

  it('supports cross-browser token_hash recovery and sets HttpOnly recovery cookie', async () => {
    const res = await callback(new NextRequest('https://datapilot-ai.duckdns.org/auth/callback?token_hash=hash-xyz&type=recovery&next=https://evil.example'))
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: 'hash-xyz', type: 'recovery' })
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/auth/reset-password')
    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).toContain('datapilot_recovery=1')
    expect(setCookie.toLowerCase()).toContain('httponly')
    expect(setCookie.toLowerCase()).toContain('secure')
  })

  it('routes PKCE code recovery to reset-password even when next query param is missing', async () => {
    mocks.getClaims.mockResolvedValueOnce({
      data: { claims: { amr: [{ method: 'recovery', timestamp: 1700000000 }] } },
      error: null,
    })
    const res = await callback(new NextRequest('https://datapilot-ai.duckdns.org/auth/callback?code=pkce-code'))
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/auth/reset-password')
    expect(res.headers.get('set-cookie')).toContain('datapilot_recovery=1')
    expect(mocks.signOut).not.toHaveBeenCalled()
  })

  it('clears auto-created session on token_hash signup verification and redirects to login?verified=1', async () => {
    const res = await callback(new NextRequest('https://datapilot-ai.duckdns.org/auth/callback?token_hash=tok-1&type=signup'))
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: 'tok-1', type: 'signup' })
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/login?verified=1')
    expect(res.headers.get('set-cookie')).toContain('datapilot_recovery=;')
  })

  it('sends expired or reused recovery links to forgot-password?error=recovery_expired', async () => {
    mocks.verifyOtp.mockResolvedValueOnce({ error: { code: 'otp_expired', message: 'Token has expired or is invalid' } })
    const res = await callback(new NextRequest('https://datapilot-ai.duckdns.org/auth/callback?token_hash=old&type=recovery'))
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/forgot-password?error=recovery_expired')
  })

  it('blocks recovery sessions from accessing /app, /login, and protected API routes', async () => {
    mocks.authenticatedSession.mockResolvedValue({
      token: 'recovery-jwt', userId: 'u1', email: 'a@example.com', isRecovery: true,
    })
    await expect(DashboardLayout({ children: <div>ws</div> })).rejects.toThrow('REDIRECT:/auth/reset-password')
    await expect(LoginPage()).rejects.toThrow('REDIRECT:/auth/reset-password')
    expect(await ResetPasswordPage()).toBeTruthy()

    const backendRes = await backendGet(
      new NextRequest('http://localhost:3001/api/backend/api/v1/connections'),
      { params: Promise.resolve({ path: ['api', 'v1', 'connections'] }) },
    )
    expect(backendRes.status).toBe(403)
    expect((await metricsGet()).status).toBe(403)
    expect((await evaluationGet()).status).toBe(403)

    // Normal sessions should be redirected away from /auth/reset-password to /app.
    mocks.authenticatedSession.mockResolvedValueOnce({
      token: 'normal-jwt', userId: 'u1', email: 'a@example.com', isRecovery: false,
    })
    await expect(ResetPasswordPage()).rejects.toThrow('REDIRECT:/app')
  })

  it('clears datapilot_recovery cookie on logout', async () => {
    const res = await logout(new Request('https://datapilot-ai.duckdns.org/auth/logout', {
      method: 'POST',
      headers: { origin: 'https://datapilot-ai.duckdns.org' },
    }))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/')
    expect(res.headers.get('set-cookie')).toContain('datapilot_recovery=;')
  })

  it('retries transient post-login 401 errors on Overview without locking into Unavailable', async () => {
    mocks.dbHealth
      .mockRejectedValueOnce(new ApiError('Authentication required.', 401))
      .mockResolvedValueOnce({ status: 'connected', database_type: 'sqlite', available: true })
    mocks.tables
      .mockRejectedValueOnce(new ApiError('Authentication required.', 401))
      .mockResolvedValueOnce({
        database: { database_type: 'sqlite', database_name: 'chinook', connection_status: 'connected', table_count: 1 },
        tables: [{ name: 'Customer', column_count: 5, row_count: 59 }],
      })
    mocks.history
      .mockRejectedValueOnce(new ApiError('Authentication required.', 401))
      .mockResolvedValueOnce({ items: [], total: 7, limit: 5, offset: 0 })
    mocks.savedQueries
      .mockRejectedValueOnce(new ApiError('Authentication required.', 401))
      .mockResolvedValueOnce([{ id: 'sq1' }, { id: 'sq2' }])
    mocks.dashboards
      .mockRejectedValueOnce(new ApiError('Authentication required.', 401))
      .mockResolvedValueOnce([{ id: 'd1' }])

    render(<TooltipProvider><Providers><Overview /></Providers></TooltipProvider>)
    expect((await screen.findAllByText('Connected', {}, { timeout: 3000 })).length).toBeGreaterThanOrEqual(1)
    expect(await screen.findByText('7')).toBeInTheDocument()
    expect(await screen.findByText('2')).toBeInTheDocument()
    expect(await screen.findByText('Customer')).toBeInTheDocument()
    expect(screen.queryByText('History endpoint unavailable')).not.toBeInTheDocument()
  })

  it('clears previous user client storage when userId changes in AppShell', async () => {
    localStorage.setItem(LAST_USER_KEY, 'user-a')
    localStorage.setItem(ACTIVE_CONN_KEY, '11111111-1111-1111-1111-111111111111')
    sessionStorage.setItem(SESSION_KEY, 'session-a')

    render(
      <TooltipProvider>
        <Providers>
          <AppShell userEmail="b@example.com" userId="user-b">
            <div>workspace</div>
          </AppShell>
        </Providers>
      </TooltipProvider>,
    )

    await waitFor(() => expect(localStorage.getItem(LAST_USER_KEY)).toBe('user-b'))
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBe('session-a')
    expect(localStorage.getItem(ACTIVE_CONN_KEY)).not.toBe('11111111-1111-1111-1111-111111111111')
  })

  it('never leaves active session cookies or redirects to verified=1 when verification signOut fails', async () => {
    mocks.createClient.mockImplementationOnce(async (pendingCookies?: Array<{ name: string; value: string; options: Record<string, unknown> }>) => {
      pendingCookies?.push({ name: 'sb-proj-auth-token', value: 'active-jwt', options: { path: '/', httpOnly: true } })
      return {
        auth: {
          exchangeCodeForSession: mocks.exchangeCodeForSession,
          verifyOtp: mocks.verifyOtp,
          getClaims: mocks.getClaims,
          signOut: vi.fn().mockResolvedValueOnce({ error: { message: 'signout failed' } }),
        },
      }
    })
    const res = await callback(new NextRequest('https://datapilot-ai.duckdns.org/auth/callback?token_hash=tok-2&type=signup', {
      headers: { cookie: 'sb-proj-auth-token.0=stale-val' },
    }))
    expect(res.headers.get('location')).toBe('https://datapilot-ai.duckdns.org/login?error=confirmation')
    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).not.toContain('active-jwt')
    expect(setCookie).not.toContain('stale-val')
    expect(setCookie).toContain('sb-proj-auth-token=;')
    expect(setCookie).toContain('sb-proj-auth-token.0=;')
  })
})
