'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Activity,
  Bookmark,
  Clock3,
  Database,
  FlaskConical,
  LayoutDashboard,
  LayoutGrid,
  Moon,
  PlugZap,
  Search,
  Settings2,
  Sparkles,
  Sun,
} from 'lucide-react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command'
import { useActiveConnection } from '@/components/providers'
import type { ConnectionSummary } from '@/lib/types'

const NAV_COMMANDS = [
  { href: '/app', label: 'Overview', icon: LayoutDashboard, group: 'Workspace' },
  { href: '/app/workspace', label: 'AI Workspace', icon: Sparkles, group: 'Workspace' },
  { href: '/app/history', label: 'Query History', icon: Clock3, group: 'Workspace' },
  { href: '/app/saved', label: 'Saved Queries', icon: Bookmark, group: 'Workspace' },
  { href: '/app/dashboards', label: 'Personal Dashboards', icon: LayoutGrid, group: 'Workspace' },
  { href: '/app/explorer', label: 'Database Explorer', icon: Database, group: 'Data' },
  { href: '/app/connections', label: 'Connections', icon: PlugZap, group: 'Data' },
  { href: '/app/inspector', label: 'Agent Inspector', icon: Search, group: 'Operations' },
  { href: '/app/observability', label: 'Observability', icon: Activity, group: 'Operations' },
  { href: '/app/evaluation', label: 'Evaluation', icon: FlaskConical, group: 'Operations' },
  { href: '/app/settings', label: 'Settings', icon: Settings2, group: 'Operations' },
] as const

interface CommandPaletteProps {
  /** Reuse connections already fetched by the parent shell to avoid duplicate API requests. */
  connections?: Pick<ConnectionSummary, 'id' | 'name'>[]
  /** Optional controlled open state for shell triggers. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onThemeChange?: (theme: 'dark' | 'light') => void
}

export function CommandPalette({
  connections = [{ id: 'demo', name: 'Chinook Demo' }],
  open: controlledOpen,
  onOpenChange,
  onThemeChange,
}: CommandPaletteProps) {
  const router = useRouter()
  const { activeConnectionId, setActiveConnectionId } = useActiveConnection()
  const [internalOpen, setInternalOpen] = useState(false)
  const open = controlledOpen ?? internalOpen
  const setOpen = onOpenChange ?? setInternalOpen

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(!open)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, setOpen])

  function runAndClose(action: () => void) {
    setOpen(false)
    action()
  }

  function applyTheme(next: 'dark' | 'light') {
    if (onThemeChange) {
      onThemeChange(next)
      return
    }
    document.documentElement.classList.toggle('light', next === 'light')
    window.dispatchEvent(new CustomEvent('datapilot-theme', { detail: next }))
  }

  const groups = ['Workspace', 'Data', 'Operations'] as const

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Jump to a page, switch database, or change theme…" />
      <CommandList>
        <CommandEmpty>No matching commands.</CommandEmpty>
        {groups.map(group => (
          <CommandGroup key={group} heading={group}>
            {NAV_COMMANDS.filter(item => item.group === group).map(item => (
              <CommandItem key={item.href} value={`${item.group} ${item.label}`} onSelect={() => runAndClose(() => router.push(item.href))}>
                <item.icon aria-hidden="true" />
                <span>{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandSeparator />
        <CommandGroup heading="Analytics Databases">
          {connections.map(conn => (
            <CommandItem
              key={conn.id}
              value={`database switch ${conn.name}`}
              onSelect={() => runAndClose(() => setActiveConnectionId(conn.id))}
            >
              <Database aria-hidden="true" />
              <span>{conn.name}</span>
              {activeConnectionId === conn.id && <CommandShortcut>Active</CommandShortcut>}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Appearance">
          <CommandItem value="theme dark mode" onSelect={() => runAndClose(() => applyTheme('dark'))}>
            <Moon aria-hidden="true" />
            <span>Switch to dark theme</span>
          </CommandItem>
          <CommandItem value="theme light mode" onSelect={() => runAndClose(() => applyTheme('light'))}>
            <Sun aria-hidden="true" />
            <span>Switch to light theme</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
