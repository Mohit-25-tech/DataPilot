import { beforeEach, expect, it, vi } from 'vitest'

const { getClaims, getSession, createServerClient } = vi.hoisted(() => ({
  getClaims: vi.fn(), getSession: vi.fn(), createServerClient: vi.fn(),
}))
vi.mock('@supabase/ssr', () => ({ createServerClient }))
vi.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: vi.fn() }) }))
vi.mock('@/lib/supabase/config', () => ({ supabaseConfig: () => ({ url: 'https://example.supabase.co', key: 'publishable' }) }))

import { authenticatedSession } from '@/lib/supabase/server'

beforeEach(() => {
  vi.clearAllMocks()
  createServerClient.mockReturnValue({ auth: { getClaims, getSession } })
})

it('restores a verified cookie session for protected pages', async () => {
  getClaims.mockResolvedValue({ data: { claims: { sub: 'user-id', email: 'user@example.com' } }, error: null })
  getSession.mockResolvedValue({ data: { session: { access_token: 'verified-token' } } })
  expect(await authenticatedSession()).toEqual({ userId: 'user-id', email: 'user@example.com', token: 'verified-token', isRecovery: false })
})

it('rejects expired or unverified cookie sessions', async () => {
  getClaims.mockResolvedValue({ data: null, error: new Error('expired') })
  expect(await authenticatedSession()).toBeNull()
  expect(getSession).not.toHaveBeenCalled()
})
