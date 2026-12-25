import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AuthForm } from '@/components/auth-form'

const { replace, refresh, signInWithPassword, signUp, resetPasswordForEmail, updateUser } = vi.hoisted(() => ({
  replace: vi.fn(), refresh: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, refresh }) }))
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signInWithPassword, signUp, resetPasswordForEmail, updateUser } }) }))

beforeEach(() => {
  vi.clearAllMocks()
  signInWithPassword.mockResolvedValue({ error: null })
  signUp.mockResolvedValue({ error: null })
  resetPasswordForEmail.mockResolvedValue({ error: null })
  updateUser.mockResolvedValue({ error: null })
})

it('signs in and opens the protected workspace', async () => {
  render(<AuthForm mode="login" />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: 'user@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: /Sign in/ }))
  await waitFor(() => expect(signInWithPassword).toHaveBeenCalledWith({ email: 'user@example.com', password: 'password123' }))
  expect(replace).toHaveBeenCalledWith('/app')
})

it('signs up with email confirmation callback', async () => {
  render(<AuthForm mode="signup" />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: 'user@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: /Create account/ }))
  await waitFor(() => expect(signUp).toHaveBeenCalled())
  expect(signUp.mock.calls[0][0].options.emailRedirectTo).toContain('/auth/callback')
  expect(screen.getByRole('status')).toHaveTextContent('Check your inbox')
})

it('requests a reset link and updates the password', async () => {
  const first = render(<AuthForm mode="forgot" />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: 'user@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: /Send reset link/ }))
  await waitFor(() => expect(resetPasswordForEmail).toHaveBeenCalled())
  expect(resetPasswordForEmail.mock.calls[0][1].redirectTo).toContain('/auth/reset-password')
  first.unmount()
  render(<AuthForm mode="reset" />)
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'different123' } })
  fireEvent.click(screen.getByRole('button', { name: /Update password/ }))
  await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: 'different123' }))
})

it('shows distinct error messages for configuration, expired, pkce, recovery, and confirmation errors', async () => {
  const cases = [
    ['configuration', 'Authentication is not configured yet'],
    ['expired', 'expired or was already used'],
    ['pkce', 'different browser'],
    ['recovery_expired', 'password reset link is invalid or expired'],
    ['confirmation', 'invalid or expired'],
  ] as const
  for (const [code, expected] of cases) {
    window.history.replaceState({}, '', `/login?error=${code}`)
    const view = render(<AuthForm mode="login" />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(expected))
    view.unmount()
  }
  window.history.replaceState({}, '', '/')
})
