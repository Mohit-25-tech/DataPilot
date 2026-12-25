'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  Check,
  Database,
  LockKeyhole,
  Moon,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sun,
  UserCheck,
} from 'lucide-react'
import { useActiveConnection } from '@/components/providers'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/components/ui/sonner'
import { api } from '@/lib/api'
import type { AccountProfile } from '@/lib/types'
import { cn } from '@/lib/utils'

type ChartPref = 'auto' | 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'

export function Settings() {
  const queryClient = useQueryClient()
  const { activeConnectionId } = useActiveConnection()
  const backend = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => api.health(signal),
    retry: false,
    staleTime: 10_000,
  })
  const database = useQuery({
    queryKey: ['database-health', activeConnectionId],
    queryFn: ({ signal }) => api.databaseHealth(signal, activeConnectionId),
    retry: false,
    staleTime: 10_000,
  })
  const account = useQuery({
    queryKey: ['account'],
    queryFn: ({ signal }) => api.account(signal),
    retry: false,
  })
  const connections = useQuery({
    queryKey: ['connections'],
    queryFn: ({ signal }) => api.connections(signal),
    retry: false,
  })
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [prefNotice, setPrefNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [savingPref, setSavingPref] = useState(false)

  useEffect(() => {
    const id = window.setTimeout(
      () => setTheme(document.documentElement.classList.contains('light') ? 'light' : 'dark'),
      0,
    )
    return () => window.clearTimeout(id)
  }, [])

  function changeTheme(value: 'dark' | 'light') {
    setTheme(value)
    window.dispatchEvent(new CustomEvent('datapilot-theme', { detail: value }))
    void api
      .updateTheme(value)
      .then(updated => {
        queryClient.setQueryData<AccountProfile>(['account'], current =>
          current ? { ...current, theme: updated.theme } : current,
        )
        toast.success(`Switched to ${value} theme`)
      })
      .catch(() => {
        toast.warning(`Applied ${value} theme locally; profile sync unavailable`)
      })
  }

  function saveWorkspacePref(patch: {
    preferred_connection_id?: string
    default_chart_type?: ChartPref
  }) {
    setPrefNotice(null)
    setSavingPref(true)
    void api
      .updatePreferences(patch)
      .then(updated => {
        queryClient.setQueryData<AccountProfile>(['account'], current =>
          current ? { ...current, ...updated } : current,
        )
        setPrefNotice({ kind: 'success', text: 'Preferences saved to your account.' })
        toast.success('Preferences saved')
      })
      .catch(() => {
        setPrefNotice({ kind: 'error', text: 'Could not save preferences right now.' })
        toast.error('Could not save preferences right now')
      })
      .finally(() => setSavingPref(false))
  }

  const availableConnections = connections.data?.length
    ? connections.data
    : [{ id: 'demo', name: 'Chinook Demo' }]

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader
        title="Settings"
        description="Appearance, workspace defaults, and service health. Keys and SQL policies stay server-side."
      />

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">Account & service health</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              void backend.refetch()
              void database.refetch()
              void account.refetch()
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
          >
            <RefreshCw className={cn('h-3 w-3', (backend.isFetching || database.isFetching) && 'animate-spin')} aria-hidden="true" />
            Check health
          </button>
        </div>
        <div className="divide-y divide-border">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <Activity className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">DataPilot API</div>
                <p className="text-[11px] text-muted-foreground">Same-origin server proxy</p>
              </div>
            </div>
            <StatusBadge
              status={
                backend.isPending
                  ? 'pending'
                  : backend.isError
                    ? 'error'
                    : backend.isSuccess
                      ? 'connected'
                      : 'unavailable'
              }
              label={
                backend.isPending
                  ? 'Checking'
                  : backend.isError
                    ? 'Error'
                    : backend.isSuccess
                      ? 'Connected'
                      : 'Unavailable'
              }
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <Database className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">Analytics database</div>
                <p className="text-[11px] text-muted-foreground">
                  {database.data?.database_type
                    ? `Dialect: ${database.data.database_type}`
                    : database.isError
                      ? 'Health check failed — click Check health to retry'
                      : 'Connection status'}
                </p>
              </div>
            </div>
            <StatusBadge
              status={
                database.isPending
                  ? 'pending'
                  : database.isError
                    ? 'error'
                    : database.data?.available
                      ? 'connected'
                      : 'unavailable'
              }
              label={
                database.isPending
                  ? 'Checking'
                  : database.isError
                    ? 'Error'
                    : database.data?.available
                      ? 'Connected'
                      : 'Unavailable'
              }
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <Server className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground">Account storage</div>
                <p className="truncate text-[11px] text-muted-foreground">
                  {account.data?.email || 'Profile and preference persistence'}
                </p>
              </div>
            </div>
            <StatusBadge
              status={account.isPending ? 'pending' : account.isSuccess ? 'connected' : 'unavailable'}
              label={account.isPending ? 'Checking' : account.isSuccess ? 'Connected' : 'Unavailable'}
            />
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-4 py-3">
          <Sun className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">Appearance</h2>
        </div>
        <div className="p-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Your theme preference syncs to your Supabase profile when available, with a local browser fallback.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {[
              {
                value: 'dark' as const,
                icon: Moon,
                label: 'Dark',
                note: 'Graphite & emerald surface',
                swatchBg: 'bg-[#090B0C]',
                swatchCard: 'bg-[#111518] border-[#262E35]',
                swatchAccent: 'bg-[#34D399]',
              },
              {
                value: 'light' as const,
                icon: Sun,
                label: 'Light',
                note: 'Crisp high-contrast surface',
                swatchBg: 'bg-[#F8FAFB]',
                swatchCard: 'bg-[#FFFFFF] border-[#E4E7EC]',
                swatchAccent: 'bg-[#067647]',
              },
            ].map(option => {
              const selected = theme === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => changeTheme(option.value)}
                  aria-pressed={selected}
                  className={cn(
                    'flex items-center gap-3.5 rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    selected
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-card hover:border-border-strong hover:bg-surface-2/60',
                  )}
                >
                  <div
                    aria-hidden="true"
                    className={cn(
                      'flex h-11 w-14 shrink-0 flex-col justify-between rounded-md border border-border p-1.5',
                      option.swatchBg,
                    )}
                  >
                    <div className={cn('h-2 w-6 rounded-sm', option.swatchAccent)} />
                    <div className={cn('h-3.5 w-full rounded-sm border', option.swatchCard)} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <option.icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                      {option.label}
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">{option.note}</p>
                  </div>
                  {selected && (
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-4 py-3">
          <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">Workspace defaults</h2>
        </div>
        <div className="space-y-4 p-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Saved to your private Supabase profile. Deleted connections automatically fall back to Chinook Demo.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pref-database">Preferred database</Label>
              <Select
                value={account.data?.preferred_connection_id || 'demo'}
                disabled={savingPref}
                onValueChange={value => saveWorkspacePref({ preferred_connection_id: value })}
              >
                <SelectTrigger id="pref-database" aria-label="Preferred database">
                  <SelectValue placeholder="Select database" />
                </SelectTrigger>
                <SelectContent>
                  {availableConnections.map(c => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pref-chart">Default chart type</Label>
              <Select
                value={account.data?.default_chart_type || 'auto'}
                disabled={savingPref}
                onValueChange={value => saveWorkspacePref({ default_chart_type: value as ChartPref })}
              >
                <SelectTrigger id="pref-chart" aria-label="Default chart type">
                  <SelectValue placeholder="Select chart type" />
                </SelectTrigger>
                <SelectContent>
                  {(['auto', 'table', 'kpi', 'bar', 'line', 'pie', 'scatter'] as const).map(v => (
                    <SelectItem key={v} value={v}>
                      <span className="capitalize">{v}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {prefNotice && (
            <p
              role="status"
              className={cn(
                'text-xs font-medium',
                prefNotice.kind === 'success' ? 'text-success' : 'text-destructive',
              )}
            >
              {prefNotice.text}
            </p>
          )}
          <div className="rounded-md border border-border bg-surface-2/60 px-3.5 py-2.5 text-[11px] text-muted-foreground">
            Database permissions, table allowlists, and SQL execution limits cannot be modified from this interface.
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-4 py-3">
          <LockKeyhole className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-foreground">Provider & security policy</h2>
        </div>
        <div className="space-y-3 p-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Gemini, OpenAI, and Groq are supported by the backend router. The frontend never reads provider API keys or reveals which credentials are configured. Model routing and SQL guardrails are managed exclusively through server-side environment settings.
          </p>
          <div className="flex flex-wrap gap-2">
            {['Gemini', 'OpenAI', 'Groq'].map(name => (
              <Badge key={name} variant="outline">
                {name} supported
              </Badge>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
