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

it('signs up with enumeration-safe messaging for new and existing emails', async () => {
  // Simulate existing account response (Supabase returns null session & empty identities with no error).
  signUp.mockResolvedValueOnce({ data: { user: { identities: [] }, session: null }, error: null })
  render(<AuthForm mode="signup" />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: ' existing@example.com ' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: /Create account/ }))
  await waitFor(() => expect(signUp).toHaveBeenCalled())
  expect(signUp.mock.calls[0][0].email).toBe('existing@example.com')
  expect(signUp.mock.calls[0][0].options.emailRedirectTo).toContain('/auth/callback')
  const status = screen.getByRole('status')
  expect(status).toHaveTextContent('If this email is eligible for a new account')
  expect(status).toHaveTextContent('Forgot password')
})

it('requests a reset link, shows recovery_expired on forgot page, and validates reset confirmation', async () => {
  window.history.replaceState({}, '', '/forgot-password?error=recovery_expired')
  const first = render(<AuthForm mode="forgot" />)
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('password reset link is invalid or expired'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Email address' }), { target: { value: ' user@example.com ' } })
  fireEvent.click(screen.getByRole('button', { name: /Send reset link/ }))
  await waitFor(() => expect(resetPasswordForEmail).toHaveBeenCalled())
  expect(resetPasswordForEmail.mock.calls[0][0]).toBe('user@example.com')
  expect(resetPasswordForEmail.mock.calls[0][1].redirectTo).toContain('/auth/callback?next=/auth/reset-password')
  expect(screen.getByRole('status')).toHaveTextContent('spam folder')
  first.unmount()
  window.history.replaceState({}, '', '/')

  render(<AuthForm mode="reset" />)
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'different123' } })
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'mismatch123' } })
  fireEvent.click(screen.getByRole('button', { name: /Update password/ }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Passwords do not match'))
  expect(updateUser).not.toHaveBeenCalled()

  updateUser.mockResolvedValueOnce({ error: { code: 'same_password', message: 'Same password' } })
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different123' } })
  fireEvent.click(screen.getByRole('button', { name: /Update password/ }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('different from your current password'))

  updateUser.mockResolvedValueOnce({ error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' } })
  fireEvent.click(screen.getByRole('button', { name: /Update password/ }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('reset session expired'))

  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    type: 'opaqueredirect',
    ok: false,
    status: 0,
  } as Response)
  const replaceSpy = vi.fn()
  const originalLocation = window.location
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, replace: replaceSpy },
  })
  try {
    updateUser.mockResolvedValueOnce({ error: null })
    fireEvent.click(screen.getByRole('button', { name: /Update password/ }))
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: 'different123' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith('/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'manual',
    }))
    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/login?reset=1'))
  } finally {
    fetchSpy.mockRestore()
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  }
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

it('locks reset view into retry-logout state when post-reset logout returns 500 or throws', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({ type: 'basic', ok: false, status: 500 } as Response)
    .mockRejectedValueOnce(new Error('network down'))
    .mockResolvedValueOnce({ type: 'opaqueredirect', ok: false, status: 0 } as Response)
  const replaceSpy = vi.fn()
  const originalLocation = window.location
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, replace: replaceSpy },
  })
  try {
    render(<AuthForm mode="reset" />)
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'newpass123' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'newpass123' } })
    fireEvent.click(screen.getByRole('button', { name: /Update password/ }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('recovery session could not be cleared'))
    expect(screen.queryByRole('link', { name: /Go to sign in/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Continue to workspace/ })).not.toBeInTheDocument()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(screen.getByText(/workspace stays locked/i)).toBeInTheDocument()

    // Retry when logout throws a network error -> stays locked, does not re-call updateUser.
    fireEvent.click(screen.getByRole('button', { name: /Clear session & sign in/ }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
    expect(updateUser).toHaveBeenCalledTimes(1)
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('recovery session could not be cleared')

    // Third attempt succeeds -> clears storage and redirects to /login?reset=1.
    fireEvent.click(screen.getByRole('button', { name: /Clear session & sign in/ }))
    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/login?reset=1'))
    expect(updateUser).toHaveBeenCalledTimes(1)
  } finally {
    fetchSpy.mockRestore()
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  }
})
