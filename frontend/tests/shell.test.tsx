import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers } from '@/components/providers'
import { AppShell } from '@/components/app-shell'

vi.mock('next/navigation', () => ({ usePathname: () => '/app' }))
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }))
vi.mock('@/lib/api', () => ({ api: { health: async () => ({ status: 'ok' }), account: async () => ({ id: 'test', email: 'test@example.com', display_name: null, theme: 'dark' }), updateTheme: async () => ({ theme: 'light' }) } }))

it('provides keyboard-accessible navigation, mobile menu and theme controls', async () => {
  render(<Providers><AppShell userEmail="test@example.com"><h1>Dashboard content</h1></AppShell></Providers>)
  expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
  expect(screen.getByLabelText('Primary navigation')).toHaveClass('mobile-open')
  await userEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
  expect(screen.getByLabelText('Primary navigation')).not.toHaveClass('mobile-open')
  await userEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
  expect(document.documentElement).toHaveClass('light')
})
