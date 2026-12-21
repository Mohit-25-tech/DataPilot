import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers } from '@/components/providers'
import { AppShell } from '@/components/app-shell'

vi.mock('next/navigation', () => ({ usePathname: () => '/' }))
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }))
vi.mock('@/lib/api', () => ({ api: { health: async () => ({ status: 'ok' }) } }))

it('provides keyboard-accessible navigation, mobile menu and theme controls', async () => {
  render(<Providers><AppShell><h1>Dashboard content</h1></AppShell></Providers>)
  expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
  expect(screen.getByLabelText('Primary navigation')).toHaveClass('mobile-open')
  await userEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
  expect(screen.getByLabelText('Primary navigation')).not.toHaveClass('mobile-open')
  await userEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
  expect(document.documentElement).toHaveClass('light')
})
