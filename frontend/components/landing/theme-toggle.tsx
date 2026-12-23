'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ThemeToggleProps {
  className?: string
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')

  useEffect(() => {
    const sync = () => setTheme(document.documentElement.classList.contains('light') ? 'light' : 'dark')
    const id = window.setTimeout(() => {
      const stored = localStorage.getItem('datapilot-theme')
      if (stored === 'light' || stored === 'dark') {
        document.documentElement.classList.toggle('light', stored === 'light')
      }
      sync()
    }, 0)
    const onThemeEvent = (event: Event) => {
      const detail = (event as CustomEvent<'dark' | 'light'>).detail
      if (detail === 'light' || detail === 'dark') {
        document.documentElement.classList.toggle('light', detail === 'light')
        setTheme(detail)
      }
    }
    window.addEventListener('datapilot-theme', onThemeEvent)
    return () => {
      window.clearTimeout(id)
      window.removeEventListener('datapilot-theme', onThemeEvent)
    }
  }, [])

  function toggle() {
    const next: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    document.documentElement.classList.toggle('light', next === 'light')
    localStorage.setItem('datapilot-theme', next)
    window.dispatchEvent(new CustomEvent('datapilot-theme', { detail: next }))
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className={cn(
        'inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-transparent text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
    </button>
  )
}
