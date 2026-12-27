'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  Bookmark,
  ChevronRight,
  Clock3,
  Database,
  FlaskConical,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react'
import { api } from '@/lib/api'
import { retryTransientAuth, transientAuthRetryDelay } from '@/lib/query-retry'
import { ACTIVE_CONN_KEY, LAST_USER_KEY, SESSION_KEY, useActiveConnection, useHistory } from '@/components/providers'
import { BrandLogo } from '@/components/landing/brand-logo'
import { CommandPalette } from '@/components/shared/command-palette'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { AccountProfile } from '@/lib/types'
import { cn } from '@/lib/utils'

const NAV_GROUPS = [
  {
    label: 'Workspace',
    items: [
      { href: '/app', label: 'Overview', icon: LayoutDashboard },
      { href: '/app/workspace', label: 'AI Workspace', icon: Sparkles },
      { href: '/app/history', label: 'Query History', icon: Clock3 },
      { href: '/app/saved', label: 'Saved Queries', icon: Bookmark },
      { href: '/app/dashboards', label: 'Dashboards', icon: LayoutGrid },
    ],
  },
  {
    label: 'Data',
    items: [
      { href: '/app/explorer', label: 'Database Explorer', icon: Database },
      { href: '/app/connections', label: 'Connections', icon: PlugZap },
    ],
  },
  {
    label: 'Operations',
    items: [
      { href: '/app/inspector', label: 'Agent Inspector', icon: Search },
      { href: '/app/observability', label: 'Observability', icon: Activity },
      { href: '/app/evaluation', label: 'Evaluation', icon: FlaskConical },
    ],
  },
] as const

const ALL_SECTIONS = [
  ...NAV_GROUPS.flatMap(group => group.items.map(item => ({ ...item, group: group.label }))),
  { href: '/app/settings', label: 'Settings', icon: Settings2, group: 'Account' },
]

const SIDEBAR_STORAGE_KEY = 'datapilot-sidebar-collapsed'

function SidebarNavContent({
  pathname,
  collapsed,
  onNavigate,
}: {
  pathname: string
  collapsed: boolean
  onNavigate?: () => void
}) {
  const renderLink = (item: { href: string; label: string; icon: typeof LayoutDashboard }) => {
    const isActive = pathname === item.href
    const link = (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          'relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          isActive
            ? 'bg-surface-2 text-foreground'
            : 'text-muted-foreground hover:bg-surface-2/60 hover:text-foreground',
          collapsed && 'justify-center px-0',
        )}
      >
        {isActive && (
          <span aria-hidden="true" className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-primary" />
        )}
        <item.icon className={cn('h-4 w-4 shrink-0', isActive && 'text-primary')} aria-hidden="true" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </Link>
    )

    if (!collapsed) return link
    return (
      <Tooltip key={item.href}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto px-2.5 py-3 scrollbar-thin">
        {NAV_GROUPS.map((group, groupIndex) => (
          <div key={group.label} className={cn(groupIndex > 0 && 'mt-5')}>
            {!collapsed && (
              <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">{group.items.map(renderLink)}</div>
          </div>
        ))}
      </div>

      <div className="border-t border-border px-2.5 py-2.5">
        <div className="space-y-0.5">
          {renderLink({ href: '/app/settings', label: 'Settings', icon: Settings2 })}
        </div>
        {!collapsed ? (
          <div className="mt-2.5 flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-2">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[11px] font-medium text-foreground">Guardrails enabled</div>
              <div className="truncate text-[10px] text-muted-foreground">Server-enforced SQL policy</div>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex justify-center">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-card text-primary">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </TooltipTrigger>
              <TooltipContent side="right">Guardrails enabled (server-enforced)</TooltipContent>
            </Tooltip>
          </div>
        )}
      </div>
    </>
  )
}

export function AppShell({ children, userEmail, userId }: { children: ReactNode; userEmail: string; userId?: string }) {
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const { activeConnectionId, setActiveConnectionId } = useActiveConnection()
  const { clear: clearHistory } = useHistory()
  const [loggingOut, setLoggingOut] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const themeHydrated = useRef(false)
  const accountMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!userId) return
    const previousUserId = localStorage.getItem(LAST_USER_KEY)
    if (previousUserId && previousUserId !== userId) {
      queryClient.clear()
      clearHistory()
      sessionStorage.removeItem(SESSION_KEY)
      localStorage.removeItem(ACTIVE_CONN_KEY)
      window.setTimeout(() => setActiveConnectionId('demo'), 0)
    }
    localStorage.setItem(LAST_USER_KEY, userId)
  }, [userId, queryClient, clearHistory, setActiveConnectionId])

  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => api.health(signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
    refetchInterval: 30_000,
  })
  const account = useQuery({
    queryKey: ['account'],
    queryFn: ({ signal }) => api.account(signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })
  const connections = useQuery({
    queryKey: ['connections'],
    queryFn: ({ signal }) => api.connections(signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })

  useEffect(() => {
    if (!connections.data || connections.data.some(item => item.id === activeConnectionId)) return
    const id = window.setTimeout(() => setActiveConnectionId('demo'), 0)
    return () => window.clearTimeout(id)
  }, [connections.data, activeConnectionId, setActiveConnectionId])

  useEffect(() => {
    const id = window.setTimeout(() => {
      const savedCollapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY)
      if (savedCollapsed === 'true') setCollapsed(true)
      themeHydrated.current = true
      const stored = localStorage.getItem('datapilot-theme')
      if (stored === 'light' || stored === 'dark') {
        setTheme(stored)
        document.documentElement.classList.toggle('light', stored === 'light')
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [])

  useEffect(() => {
    const update = (event: Event) => {
      themeHydrated.current = true
      setTheme((event as CustomEvent<'dark' | 'light'>).detail)
    }
    window.addEventListener('datapilot-theme', update)
    return () => window.removeEventListener('datapilot-theme', update)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
    if (themeHydrated.current) localStorage.setItem('datapilot-theme', theme)
  }, [theme])

  useEffect(() => {
    const selected = account.data?.theme
    if (!selected) return
    const id = window.setTimeout(() => {
      themeHydrated.current = true
      setTheme(selected)
    }, 0)
    return () => window.clearTimeout(id)
  }, [account.data?.theme])

  useEffect(() => {
    if (!accountOpen) return
    function onDocClick(event: MouseEvent) {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setAccountOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [accountOpen])

  async function handleLogout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loggingOut) return
    setLoggingOut(true)
    try {
      const response = await fetch('/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'manual',
      })
      if (response.type !== 'opaqueredirect' && !response.ok) {
        throw new Error('Logout failed')
      }
      queryClient.clear()
      clearHistory()
      sessionStorage.removeItem(SESSION_KEY)
      localStorage.removeItem(ACTIVE_CONN_KEY)
      localStorage.removeItem(LAST_USER_KEY)
      setAccountOpen(false)
      window.location.replace('/')
    } catch {
      setLoggingOut(false)
      toast.error('Could not sign out right now. Please try again.')
    }
  }

  function toggleCollapsed() {
    setCollapsed(current => {
      const next = !current
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next))
      return next
    })
  }

  function changeTheme(value: 'dark' | 'light') {
    themeHydrated.current = true
    setTheme(value)
    void api.updateTheme(value).then(updated => {
      queryClient.setQueryData<AccountProfile>(['account'], current =>
        current ? { ...current, theme: updated.theme } : current,
      )
    }).catch(() => undefined)
  }

  const displayName = account.data?.display_name || userEmail
  const initials = (displayName || userEmail || 'DP').slice(0, 2).toUpperCase()
  const active = ALL_SECTIONS.find(item => item.href === pathname) || ALL_SECTIONS[0]
  const availableConnections = connections.data?.length
    ? connections.data
    : [{ id: 'demo', name: 'Chinook Demo' }]
  const healthLabel = health.isPending ? 'Checking backend' : health.isError ? 'Backend offline' : 'API connected'

  return (
    <div className="app-shell">
      <a
        href="#app-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 py-2 focus:text-xs focus:font-semibold focus:text-primary-foreground"
      >
        Skip to content
      </a>

      {/* Desktop Rail Sidebar */}
      <aside
        aria-label="Primary navigation"
        className={cn(
          'sticky top-0 z-30 hidden h-screen shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-150 lg:flex',
          collapsed ? 'w-[var(--sidebar-collapsed-width)]' : 'w-[var(--sidebar-width)]',
        )}
      >
        <div
          className={cn(
            'flex h-[var(--topbar-height)] items-center border-b border-border px-3',
            collapsed ? 'justify-center' : 'justify-between',
          )}
        >
          <Link
            href="/app"
            className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BrandLogo size="sm" showWordmark={!collapsed} />
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Collapse sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {collapsed && (
          <div className="flex justify-center border-b border-border py-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label="Expand sidebar"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
                >
                  <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Expand sidebar</TooltipContent>
            </Tooltip>
          </div>
        )}
        <SidebarNavContent pathname={pathname} collapsed={collapsed} />
      </aside>

      {/* Mobile Drawer (Radix Sheet) */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="flex w-64 flex-col gap-0 p-0" showCloseButton={false}>
          <SheetHeader className="flex h-[var(--topbar-height)] flex-row items-center justify-between border-b border-border px-4 pr-3">
            <SheetTitle>
              <BrandLogo size="sm" />
            </SheetTitle>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          </SheetHeader>
          <nav aria-label="Mobile navigation" className="flex flex-1 flex-col overflow-hidden">
            <SidebarNavContent pathname={pathname} collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>

      {/* Main Column */}
      <div className="shell-main">
        <header className="sticky top-0 z-20 flex h-[var(--topbar-height)] items-center justify-between gap-3 border-b border-border bg-background/95 px-4 backdrop-blur-sm sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-surface-2 hover:text-foreground lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="hidden text-muted-foreground sm:inline">{active.group}</span>
              <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-muted-foreground/60 sm:inline" aria-hidden="true" />
              <span className="truncate font-semibold text-foreground">{active.label}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command palette"
              className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-card px-2.5 text-xs text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
            >
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">Search…</span>
              <kbd className="hidden rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
                ⌘K
              </kbd>
            </button>

            {/* Active Database Switcher */}
            <div className="hidden md:block">
              <Select value={activeConnectionId} onValueChange={setActiveConnectionId}>
                <SelectTrigger size="sm" aria-label="Active analytics database" className="w-[168px] lg:w-[190px]">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Database className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <SelectValue placeholder="Database" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {availableConnections.map(conn => (
                    <SelectItem key={conn.id} value={conn.id}>
                      {conn.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Health Indicator */}
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  aria-label={healthLabel}
                  className="hidden h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-muted-foreground sm:inline-flex"
                >
                  <span
                    className={cn(
                      'status-dot',
                      health.isPending && 'warning',
                      health.isError && 'offline',
                    )}
                    aria-hidden="true"
                  />
                  <span className="hidden xl:inline">{healthLabel}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>{healthLabel}</TooltipContent>
            </Tooltip>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={() => changeTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-transparent text-muted-foreground transition-colors hover:border-border-strong hover:bg-surface-2 hover:text-foreground"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </button>

            {/* Account Menu */}
            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                onClick={() => setAccountOpen(open => !open)}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-[11px] font-semibold text-foreground transition-colors hover:border-border-strong"
              >
                {initials}
              </button>
              {accountOpen && (
                <div
                  role="menu"
                  aria-label="Account options"
                  className="absolute right-0 mt-1.5 w-60 overflow-hidden rounded-lg border border-border bg-popover p-1.5 shadow-[var(--shadow-popover)]"
                >
                  <div className="border-b border-border px-2.5 py-2">
                    <div className="truncate text-xs font-semibold text-foreground">{displayName}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{userEmail}</div>
                  </div>
                  <div className="py-1">
                    <Link
                      role="menuitem"
                      href="/app/settings"
                      onClick={() => setAccountOpen(false)}
                      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-surface-2"
                    >
                      <Settings2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      Settings
                    </Link>
                    <Link
                      role="menuitem"
                      href="/app/connections"
                      onClick={() => setAccountOpen(false)}
                      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-surface-2"
                    >
                      <PlugZap className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      Connections
                    </Link>
                  </div>
                  <div className="border-t border-border pt-1">
                    <form action="/auth/logout" method="post" onSubmit={handleLogout}>
                      <button
                        role="menuitem"
                        type="submit"
                        disabled={loggingOut}
                        className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-60"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        {loggingOut ? 'Signing out…' : 'Log out'}
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main id="app-main-content" className="content-area">
          {children}
        </main>
      </div>

      <CommandPalette
        connections={availableConnections}
        open={commandOpen}
        onOpenChange={setCommandOpen}
        onThemeChange={changeTheme}
      />
    </div>
  )
}
