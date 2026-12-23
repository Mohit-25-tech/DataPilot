import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import LandingPage from '@/app/page'
import { AuthForm } from '@/components/auth-form'
import { ProductPreview } from '@/components/landing/product-preview'
import { ThemeToggle } from '@/components/landing/theme-toggle'

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: {} }) }))

describe('Phase 13B.3 Landing & Authentication', () => {
  afterEach(() => {
    document.documentElement.classList.remove('light')
    localStorage.clear()
  })

  it('renders landing page with working navigation, honest preview, security section, and repo link', () => {
    render(<LandingPage />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Ask your data/i)
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main-content')
    expect(screen.getAllByRole('link', { name: /Get Started/i }).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/Mohit-25-tech/DataPilot',
    )
    expect(screen.getByText('Illustrative example')).toBeInTheDocument()
    expect(screen.getByText('Seven explicit stages from question to answer.')).toBeInTheDocument()
    expect(screen.getByText('Boundaries enforced on the server.')).toBeInTheDocument()
  })

  it('switches scenarios inside the interactive ProductPreview', async () => {
    const user = userEvent.setup()
    render(<ProductPreview />)
    expect(screen.getByText(/total invoice revenue by country/i)).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Blocked mutation' }))
    expect(screen.getByText('READ_ONLY_VIOLATION')).toBeInTheDocument()
    expect(screen.getByText('Rejected')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Agent trace' }))
    expect(screen.getByText('classify_intent')).toBeInTheDocument()
    expect(screen.getByText('execute_safe_query')).toBeInTheDocument()
  })

  it('toggles dark and light themes and persists preference', async () => {
    const user = userEvent.setup()
    render(<ThemeToggle />)
    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(localStorage.getItem('datapilot-theme')).toBe('light')

    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
    expect(document.documentElement.classList.contains('light')).toBe(false)
    expect(localStorage.getItem('datapilot-theme')).toBe('dark')
  })

  it('supports accessible password visibility toggle without breaking Password label lookup', async () => {
    const user = userEvent.setup()
    render(<AuthForm mode="login" />)
    const input = screen.getByLabelText('Password')
    expect(input).toHaveAttribute('type', 'password')

    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(input).toHaveAttribute('type', 'text')

    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(input).toHaveAttribute('type', 'password')
  })
})
