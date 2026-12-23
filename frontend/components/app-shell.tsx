'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowUpRight, BarChart3, Bookmark, ChevronRight, Clock3, Database, FlaskConical, LayoutDashboard, LayoutGrid, LogOut, Menu, Moon, PanelLeftClose, PlugZap, Search, Settings2, ShieldCheck, Sparkles, Sun, X } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { api } from '@/lib/api'
import { useActiveConnection } from '@/components/providers'
import type { AccountProfile } from '@/lib/types'
import { cn } from '@/lib/utils'

const sections = [
  { href: '/app', label: 'Overview', icon: LayoutDashboard },
  { href: '/app/workspace', label: 'AI Workspace', icon: Sparkles },
  { href: '/app/history', label: 'Query History', icon: Clock3 },
  { href: '/app/saved', label: 'Saved Queries', icon: Bookmark },
  { href: '/app/dashboards', label: 'Dashboards', icon: LayoutGrid },
  { href: '/app/explorer', label: 'Database Explorer', icon: Database },
  { href: '/app/connections', label: 'Connections', icon: PlugZap },
  { href: '/app/inspector', label: 'Agent Inspector', icon: Search },
  { href: '/app/observability', label: 'Observability', icon: Activity },
  { href: '/app/evaluation', label: 'Evaluation', icon: FlaskConical },
  { href: '/app/settings', label: 'Settings', icon: Settings2 },
]

export function AppShell({ children, userEmail }: { children: ReactNode; userEmail: string }) {
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const { activeConnectionId, setActiveConnectionId } = useActiveConnection()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const themeHydrated = useRef(false)
  const reduced = useReducedMotion()
  const health = useQuery({ queryKey: ['health'], queryFn: ({ signal }) => api.health(signal), refetchInterval: 30_000 })
  const account = useQuery({ queryKey: ['account'], queryFn: ({ signal }) => api.account(signal), retry: false })
  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal), retry: false })
  useEffect(() => {
    if (!connections.data || connections.data.some(item => item.id === activeConnectionId)) return
    const id = window.setTimeout(() => setActiveConnectionId('demo'), 0)
    return () => window.clearTimeout(id)
  }, [connections.data, activeConnectionId, setActiveConnectionId])
  const displayName = account.data?.display_name || userEmail
  useEffect(() => {
    const id = window.setTimeout(() => {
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
  function changeTheme(value: 'dark' | 'light') {
    themeHydrated.current = true
    setTheme(value)
    void api.updateTheme(value).then(updated => {
      queryClient.setQueryData<AccountProfile>(['account'], current => current ? { ...current, theme: updated.theme } : current)
    }).catch(() => undefined)
  }
  const active = sections.find(item => item.href === pathname) || sections[0]

  return <div className="app-shell">
    <button className={cn('mobile-backdrop', mobileOpen && 'visible')} aria-label="Close navigation" onClick={() => setMobileOpen(false)} />
    <aside className={cn('sidebar', collapsed && 'collapsed', mobileOpen && 'mobile-open')} aria-label="Primary navigation">
      <div className="sidebar-brand">
        <div className="brand-mark"><BarChart3 size={19} strokeWidth={2.5} /></div>
        <div className="brand-copy"><div className="brand-title">DataPilot<span className="text-primary">.</span></div><div className="brand-sub">Analytics intelligence</div></div>
        <button className="ml-auto hidden lg:block text-muted-foreground hover:text-foreground" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(value => !value)}>{collapsed ? <ChevronRight size={17} /> : <PanelLeftClose size={17} />}</button>
        <button className="ml-auto lg:hidden text-muted-foreground" aria-label="Close menu" onClick={() => setMobileOpen(false)}><X size={19} /></button>
      </div>
      <nav className="nav-section"><div className="nav-label">Workspace</div><div className="space-y-1">{sections.slice(0, 8).map(item => <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)} aria-current={pathname === item.href ? 'page' : undefined} title={item.label} className={cn('nav-link', pathname === item.href && 'active')}><item.icon className="nav-icon" size={18} strokeWidth={1.8} /><span className="nav-copy">{item.label}</span></Link>)}</div></nav>
      <nav className="nav-section !pt-5"><div className="nav-label">Intelligence</div><div className="space-y-1">{sections.slice(8).map(item => <Link key={item.href} href={item.href} onClick={() => setMobileOpen(false)} aria-current={pathname === item.href ? 'page' : undefined} title={item.label} className={cn('nav-link', pathname === item.href && 'active')}><item.icon className="nav-icon" size={18} strokeWidth={1.8} /><span className="nav-copy">{item.label}</span></Link>)}</div></nav>
      <div className="sidebar-bottom"><div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3"><div className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-secondary text-primary"><ShieldCheck size={16} /></div><div className="sidebar-bottom-copy min-w-0"><div className="text-xs font-semibold">Guardrails active</div><div className="text-[11px] text-muted-foreground">Policy enforced server-side</div></div></div></div>
    </aside>
    <div className="shell-main">
      <header className="topbar">
        <div className="flex items-center gap-4 min-w-0"><button className="icon-button lg:hidden" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={19} /></button><div className="hidden sm:flex items-center gap-2 text-xs text-muted-foreground"><span>Workspace</span><ChevronRight size={13} /><span className="text-foreground font-medium">{active.label}</span></div><span className="sm:hidden text-sm font-semibold">{active.label}</span></div>
        <div className="flex items-center gap-3"><label className="hidden md:flex items-center gap-2 text-[11px] text-muted-foreground"><Database size={13} className="text-primary" /><span className="sr-only">Active analytics database</span><select aria-label="Active analytics database" value={activeConnectionId} onChange={event => setActiveConnectionId(event.target.value)} className="h-8 max-w-44 rounded-lg border border-border bg-card px-2 text-xs text-foreground outline-none focus:border-primary">{(connections.data || [{ id: 'demo', name: 'Chinook Demo' }]).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><div className="hidden sm:flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-[11px] font-medium text-muted-foreground"><span className={cn('status-dot', health.isError && 'offline')} />{health.isPending ? 'Checking backend' : health.isError ? 'Backend offline' : 'System connected'}</div><button className="icon-button" aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => changeTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button><div className="hidden max-w-40 truncate text-xs text-muted-foreground sm:block" title={userEmail}>{displayName}</div><div className="flex h-8 w-8 items-center justify-center rounded-full border border-primary/30 bg-primary/15 text-[11px] font-bold text-primary" aria-label={`Signed in as ${userEmail}`}>{userEmail.slice(0, 2).toUpperCase() || 'DP'}</div><form action="/auth/logout" method="post"><button className="icon-button" type="submit" aria-label="Log out"><LogOut size={16} /></button></form></div>
      </header>
      <motion.main key={pathname} initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .26 }} className="content-area">{children}</motion.main>
      <footer className="mx-auto max-w-[1500px] border-t border-border px-6 py-5 text-xs text-muted-foreground flex items-center justify-between"><span>DataPilot · Guardrailed analytics</span><span className="flex items-center gap-1">Built for clarity <ArrowUpRight size={12} /></span></footer>
    </div>
  </div>
}
