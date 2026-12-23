import { beforeEach, expect, it, vi } from 'vitest'

const { exchangeCodeForSession, verifyOtp, signOut, createClient } = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(), verifyOtp: vi.fn(), signOut: vi.fn(), createClient: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient }))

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

it('exchanges an email-confirmation code for a session', async () => {
  const response = await callback(new NextRequest('http://localhost:3001/auth/callback?code=valid'))
  expect(exchangeCodeForSession).toHaveBeenCalledWith('valid')
  expect(response.headers.get('location')).toBe('http://localhost:3001/app')
})

it('routes a recovery token to password update without accepting an external redirect', async () => {
  const response = await callback(new NextRequest('http://localhost:3001/auth/callback?token_hash=valid&type=recovery&next=https://example.invalid'))
  expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'valid', type: 'recovery' })
  expect(response.headers.get('location')).toBe('http://localhost:3001/auth/reset-password')
})

it('ends the cookie session on logout', async () => {
  const response = await logout(new Request('http://localhost:3001/auth/logout', { method: 'POST' }))
  expect(signOut).toHaveBeenCalledOnce()
  expect(response.status).toBe(303)
  expect(response.headers.get('location')).toBe('http://localhost:3001/')
})
