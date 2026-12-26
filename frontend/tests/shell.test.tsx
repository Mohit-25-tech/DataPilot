import { expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers } from '@/components/providers'
import { AppShell } from '@/components/app-shell'
import { TooltipProvider } from '@/components/ui/tooltip'

const push = vi.fn()
vi.mock('next/navigation', () => ({ usePathname: () => '/app', useRouter: () => ({ push }) }))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))
vi.mock('@/lib/api', () => ({
  api: {
    health: async () => ({ status: 'ok' }),
    connections: async () => [
      {
        id: 'demo',
        name: 'Chinook Demo',
        db_type: 'sqlite',
        host: null,
        port: null,
        database_name: 'chinook',
        username: null,
        tls_mode: null,
        allowed_schemas: [],
        allowed_tables: [],
        credential_version: 0,
        last_status: 'connected',
        last_tested_at: null,
        is_demo: true,
      },
    ],
    account: async () => ({ id: 'test', email: 'test@example.com', display_name: 'Test Analyst', theme: 'dark' }),
    updateTheme: async () => ({ theme: 'light' }),
  },
}))

it('provides keyboard-accessible navigation, mobile Sheet drawer, sidebar collapse, command palette, account menu, and theme toggle', async () => {
  const user = userEvent.setup()
  render(
    <TooltipProvider>
      <Providers>
        <AppShell userEmail="test@example.com">
          <h1>Dashboard content</h1>
        </AppShell>
      </Providers>
    </TooltipProvider>,
  )

  expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')

  // Collapse & expand desktop sidebar
  await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
  expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Expand sidebar' }))

  // Mobile Radix Sheet drawer open & close
  await user.click(screen.getByRole('button', { name: 'Open navigation' }))
  expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Close navigation' }))
  await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).not.toBeInTheDocument())

  // Command palette opens and dismisses with Escape
  await user.click(screen.getByRole('button', { name: 'Open command palette' }))
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  // Account menu displays user info & logout
  await user.click(screen.getByRole('button', { name: 'Account menu' }))
  expect(screen.getByRole('menu', { name: 'Account options' })).toBeInTheDocument()
  expect(screen.getByText('test@example.com')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Log out' })).toBeInTheDocument()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

  // Theme toggle
  await user.click(screen.getByRole('button', { name: 'Switch to light theme' }))
  expect(document.documentElement).toHaveClass('light')
})

it('clears client user state and redirects directly to landing page on logout', async () => {
  const user = userEvent.setup()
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
  localStorage.setItem('datapilot-active-connection', 'demo')
  sessionStorage.setItem('datapilot-conversation-session', 'sess-abc')

  try {
    render(
      <TooltipProvider>
        <Providers>
          <AppShell userEmail="test@example.com">
            <h1>Dashboard content</h1>
          </AppShell>
        </Providers>
      </TooltipProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }))

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/'))
    expect(fetchSpy).toHaveBeenCalledWith('/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'manual',
    })
    expect(localStorage.getItem('datapilot-active-connection')).toBeNull()
    expect(sessionStorage.getItem('datapilot-conversation-session')).toBeNull()
  } finally {
    fetchSpy.mockRestore()
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  }
})

it('preserves client state and keeps logout retryable if logout fails', async () => {
  const user = userEvent.setup()
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
    type: 'basic',
    ok: false,
    status: 500,
  } as Response)
  const replaceSpy = vi.fn()
  const originalLocation = window.location
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, replace: replaceSpy },
  })
  localStorage.setItem('datapilot-active-connection', 'demo')
  sessionStorage.setItem('datapilot-conversation-session', 'sess-abc')

  try {
    render(
      <TooltipProvider>
        <Providers>
          <AppShell userEmail="test@example.com">
            <h1>Dashboard content</h1>
          </AppShell>
        </Providers>
      </TooltipProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Log out' }))

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(localStorage.getItem('datapilot-active-connection')).toBe('demo')
    expect(sessionStorage.getItem('datapilot-conversation-session')).toBe('sess-abc')
    expect(await screen.findByRole('menuitem', { name: 'Log out' })).not.toBeDisabled()
  } finally {
    fetchSpy.mockRestore()
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  }
})
