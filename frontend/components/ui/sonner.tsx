'use client'

import { useEffect, useState } from 'react'
import { Toaster as SonnerToaster, toast, type ToasterProps } from 'sonner'

export function Toaster(props: ToasterProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')

  useEffect(() => {
    const sync = () => setTheme(document.documentElement.classList.contains('light') ? 'light' : 'dark')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return (
    <SonnerToaster
      theme={theme}
      position="bottom-right"
      closeButton
      toastOptions={{
        classNames: {
          toast:
            'group rounded-lg border border-border bg-popover text-popover-foreground shadow-[var(--shadow-popover)] font-sans text-xs',
          title: 'font-medium text-foreground',
          description: 'text-muted-foreground',
          actionButton: 'bg-primary text-primary-foreground rounded-md text-xs font-medium px-2.5 py-1',
          cancelButton: 'border border-border bg-secondary text-foreground rounded-md text-xs font-medium px-2.5 py-1',
          closeButton: 'border border-border bg-card text-muted-foreground hover:text-foreground',
          success: 'border-success/40',
          error: 'border-destructive/40',
          warning: 'border-warning/40',
          info: 'border-info/40',
        },
      }}
      {...props}
    />
  )
}

export { toast }
