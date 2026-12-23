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
