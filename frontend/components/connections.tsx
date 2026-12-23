'use client'

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Database,
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useActiveConnection } from '@/components/providers'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { ErrorBanner } from '@/components/shared/error-banner'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import type { ConnectionSummary, TlsMode } from '@/lib/types'
import { cn } from '@/lib/utils'

interface FormState {
  name: string
  host: string
  port: string
  database_name: string
  username: string
  password: string
  tls_mode: TlsMode
  allowed_schemas: string
  allowed_tables: string
}

const EMPTY_FORM: FormState = {
  name: '',
  host: '',
  port: '5432',
  database_name: '',
  username: '',
  password: '',
  tls_mode: 'require',
  allowed_schemas: 'public',
  allowed_tables: '',
}

function parseList(value: string) {
  return value.split(',').map(item => item.trim()).filter(Boolean)
}

export function Connections() {
  const queryClient = useQueryClient()
  const { activeConnectionId, setActiveConnectionId } = useActiveConnection()
  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ConnectionSummary | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ConnectionSummary | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [showPassword, setShowPassword] = useState(false)
  const [formMessage, setFormMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [cardStatus, setCardStatus] = useState<Record<string, { kind: 'ok' | 'error'; text: string }>>({})

  function openAdd() {
    setEditing(null)
    setForm(EMPTY_FORM)
    setShowPassword(false)
    setFormMessage(null)
    setFormOpen(true)
  }

  function openEdit(item: ConnectionSummary) {
    setEditing(item)
    setForm({
      name: item.name,
      host: item.host || '',
      port: String(item.port || 5432),
      database_name: item.database_name,
      username: item.username || '',
      password: '',
      tls_mode: item.tls_mode || 'require',
      allowed_schemas: item.allowed_schemas.join(', ') || 'public',
      allowed_tables: item.allowed_tables.join(', '),
    })
    setShowPassword(false)
    setFormMessage(null)
    setFormOpen(true)
  }

  const testDraftMutation = useMutation({
    mutationFn: () =>
      api.testConnection({
        db_type: 'postgresql',
        host: form.host.trim(),
        port: Number(form.port) || 5432,
        database_name: form.database_name.trim(),
        username: form.username.trim(),
        password: form.password,
        tls_mode: form.tls_mode,
      }),
    onSuccess: result =>
      setFormMessage({
        kind: result.ok ? 'ok' : 'error',
        text: result.ok && result.latency_ms != null ? `${result.message} (${result.latency_ms.toFixed(0)} ms)` : result.message,
      }),
    onError: err =>
      setFormMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Connection test failed.',
      }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const port = Number(form.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ApiError('Port must be between 1 and 65535.', 400)
      }
      const schemas = parseList(form.allowed_schemas)
      const tables = parseList(form.allowed_tables)
      if (editing) {
        return api.updateConnection(editing.id, {
          name: form.name.trim(),
          host: form.host.trim(),
          port,
          database_name: form.database_name.trim(),
          username: form.username.trim(),
          ...(form.password ? { password: form.password } : {}),
          tls_mode: form.tls_mode,
          allowed_schemas: schemas.length ? schemas : ['public'],
          allowed_tables: tables,
        })
      }
      if (!form.password) throw new ApiError('Password is required for a new connection.', 400)
      return api.createConnection({
        name: form.name.trim(),
        db_type: 'postgresql',
        host: form.host.trim(),
        port,
        database_name: form.database_name.trim(),
        username: form.username.trim(),
        password: form.password,
        tls_mode: form.tls_mode,
        allowed_schemas: schemas.length ? schemas : ['public'],
        allowed_tables: tables,
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['connections'] })
      setFormOpen(false)
      setEditing(null)
      setForm(EMPTY_FORM)
      setFormMessage(null)
      toast.success(editing ? 'Connection updated' : 'Connection saved')
    },
    onError: err =>
      setFormMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save connection.',
      }),
  })

  const testSavedMutation = useMutation({
    mutationFn: (id: string) => api.testSavedConnection(id),
    onSuccess: async (result, id) => {
      setCardStatus(previous => ({
        ...previous,
        [id]: {
          kind: result.ok ? 'ok' : 'error',
          text: result.ok && result.latency_ms != null ? `${result.message} (${result.latency_ms.toFixed(0)} ms)` : result.message,
        },
      }))
      if (result.ok) toast.success('Connection verified')
      else toast.error(result.message)
      await queryClient.invalidateQueries({ queryKey: ['connections'] })
    },
    onError: (err, id) => {
      const text = err instanceof ApiError ? err.message : 'Connection test failed.'
      setCardStatus(previous => ({ ...previous, [id]: { kind: 'error', text } }))
      toast.error(text)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id),
    onSuccess: async (_data, id) => {
      if (activeConnectionId === id) setActiveConnectionId('demo')
      setDeleteTarget(null)
      toast.success('Connection deleted')
      await queryClient.invalidateQueries({ queryKey: ['connections'] })
    },
    onError: (err, id) => {
      const text = err instanceof ApiError ? err.message : 'Could not delete connection.'
      setCardStatus(previous => ({ ...previous, [id]: { kind: 'error', text } }))
      toast.error(text)
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormMessage(null)
    saveMutation.mutate()
  }

  const items = connections.data || []

  return (
    <div className="space-y-5">
      <PageHeader
        title="Connections"
        description="Manage read-only PostgreSQL analytics sources alongside the built-in Chinook demo. Credentials are encrypted at rest and never returned."
        badge={connections.data ? <Badge>{items.length} configured</Badge> : undefined}
        actions={
          <Button size="sm" onClick={openAdd}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add PostgreSQL source
          </Button>
        }
      />

      {connections.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map(i => <Skeleton key={i} className="h-44 w-full" />)}
        </div>
      ) : connections.isError ? (
        <ErrorBanner
          title="Unable to load connections"
          message="Confirm the backend is running and try again."
          onRetry={() => void connections.refetch()}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map(item => {
            const active = activeConnectionId === item.id
            const note = cardStatus[item.id]
            const isTesting = testSavedMutation.isPending && testSavedMutation.variables === item.id
            return (
              <article
                key={item.id}
                className={cn(
                  'flex min-w-0 flex-col gap-3.5 rounded-lg border bg-card p-4 transition-colors',
                  active ? 'border-primary/60' : 'border-border hover:border-border-strong',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                      <Database className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-sm font-semibold text-foreground">{item.name}</h2>
                        {item.is_demo && <StatusBadge status="demo" showIcon={false} />}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                        {item.is_demo
                          ? 'SQLite · read-only demo'
                          : `PostgreSQL · ${item.host}:${item.port}/${item.database_name}`}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {active && (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Active
                      </Badge>
                    )}
                    <StatusBadge status={item.last_status} />
                  </div>
                </div>

                <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 rounded-md border border-border bg-background/60 px-3 py-2.5 text-[11px] sm:grid-cols-2">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <dt className="shrink-0 text-muted-foreground">TLS</dt>
                    <dd className="truncate font-mono font-medium text-foreground">{item.tls_mode || 'Local'}</dd>
                  </div>
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <dt className="shrink-0 text-muted-foreground">Cred rev</dt>
                    <dd className="truncate font-mono font-medium text-foreground">
                      {item.is_demo ? '—' : `v${item.credential_version}`}
                    </dd>
                  </div>
                  <div className="flex min-w-0 items-center justify-between gap-2 sm:col-span-2">
                    <dt className="shrink-0 text-muted-foreground">Schemas</dt>
                    <dd className="truncate font-mono text-foreground">
                      {item.is_demo ? 'Chinook allowlist' : item.allowed_schemas.join(', ')}
                    </dd>
                  </div>
                  {!item.is_demo && item.allowed_tables.length > 0 && (
                    <div className="flex min-w-0 items-center justify-between gap-2 sm:col-span-2">
                      <dt className="shrink-0 text-muted-foreground">Tables</dt>
                      <dd className="truncate font-mono text-foreground">{item.allowed_tables.join(', ')}</dd>
                    </div>
                  )}
                </dl>

                {note && (
                  <p
                    role={note.kind === 'error' ? 'alert' : 'status'}
                    className={cn(
                      'rounded-md border px-3 py-1.5 text-xs',
                      note.kind === 'error'
                        ? 'border-destructive/35 bg-destructive/10 text-destructive'
                        : 'border-success/35 bg-success/10 text-foreground',
                    )}
                  >
                    {note.text}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <Button
                    size="sm"
                    variant={active ? 'outline' : 'default'}
                    disabled={active}
                    onClick={() => setActiveConnectionId(item.id)}
                  >
                    {active ? 'Selected' : 'Use for analytics'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isTesting}
                    onClick={() => testSavedMutation.mutate(item.id)}
                  >
                    {isTesting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Test
                  </Button>
                  {!item.is_demo && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => openEdit(item)}>
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                      <button
                        type="button"
                        className="icon-button ml-auto"
                        aria-label={`Delete ${item.name}`}
                        onClick={() => setDeleteTarget(item)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>
          Use a dedicated PostgreSQL role granted <strong className="text-foreground">SELECT only</strong>. Queries execute in read-only transactions with statement timeouts, row limits, SSRF checks, and AES-256-GCM encrypted credentials.
        </p>
      </div>

      {/* Add / Edit PostgreSQL Connection Dialog */}
      <Dialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) setFormMessage(null) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl scrollbar-thin">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.name}` : 'Add PostgreSQL connection'}</DialogTitle>
            <DialogDescription>
              TLS is required. Loopback, private, reserved, metadata, and internal app-database hosts are blocked.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Section 1: Identity */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="conn-name">Connection name</Label>
                <Input
                  id="conn-name"
                  required
                  maxLength={80}
                  value={form.name}
                  onChange={e => setForm(s => ({ ...s, name: e.target.value }))}
                  placeholder="Sales Warehouse"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-type">Database type</Label>
                <Input id="conn-type" disabled value="PostgreSQL (read-only)" className="bg-surface-2 text-muted-foreground" />
              </div>
            </div>

            {/* Section 2: Host, Port, DB */}
            <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
              <div className="space-y-1.5">
                <Label htmlFor="conn-host">Host</Label>
                <Input
                  id="conn-host"
                  required
                  maxLength={253}
                  value={form.host}
                  onChange={e => setForm(s => ({ ...s, host: e.target.value }))}
                  placeholder="db.example.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-port">Port</Label>
                <Input
                  id="conn-port"
                  required
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={e => setForm(s => ({ ...s, port: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="conn-db">Database name</Label>
                <Input
                  id="conn-db"
                  required
                  maxLength={128}
                  value={form.database_name}
                  onChange={e => setForm(s => ({ ...s, database_name: e.target.value }))}
                  placeholder="analytics"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-tls">TLS mode</Label>
                <Select value={form.tls_mode} onValueChange={value => setForm(s => ({ ...s, tls_mode: value as TlsMode }))}>
                  <SelectTrigger id="conn-tls">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="require">require</SelectItem>
                    <SelectItem value="verify-ca">verify-ca</SelectItem>
                    <SelectItem value="verify-full">verify-full</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Section 3: Credentials */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="conn-user">Username</Label>
                <Input
                  id="conn-user"
                  required
                  maxLength={128}
                  autoComplete="off"
                  value={form.username}
                  onChange={e => setForm(s => ({ ...s, username: e.target.value }))}
                  placeholder="datapilot_ro"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-password">
                  {editing ? 'New password (optional)' : 'Password'}
                </Label>
                <div className="relative">
                  <Input
                    id="conn-password"
                    type={showPassword ? 'text' : 'password'}
                    required={!editing}
                    autoComplete="new-password"
                    maxLength={512}
                    value={form.password}
                    onChange={e => setForm(s => ({ ...s, password: e.target.value }))}
                    placeholder={editing ? 'Leave blank to keep existing' : 'Read-only role password'}
                    className="pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(current => !current)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Section 4: Allowlist scope */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="conn-schemas">Allowed schemas</Label>
                <Input
                  id="conn-schemas"
                  value={form.allowed_schemas}
                  onChange={e => setForm(s => ({ ...s, allowed_schemas: e.target.value }))}
                  placeholder="public"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="conn-tables">Allowed tables (optional)</Label>
                <Input
                  id="conn-tables"
                  value={form.allowed_tables}
                  onChange={e => setForm(s => ({ ...s, allowed_tables: e.target.value }))}
                  placeholder="Comma-separated"
                />
              </div>
            </div>

            {formMessage && (
              <p
                role={formMessage.kind === 'error' ? 'alert' : 'status'}
                className={cn(
                  'rounded-md border px-3 py-2 text-xs',
                  formMessage.kind === 'error'
                    ? 'border-destructive/35 bg-destructive/10 text-destructive'
                    : 'border-success/35 bg-success/10 text-foreground',
                )}
              >
                {formMessage.text}
              </p>
            )}

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={
                  testDraftMutation.isPending ||
                  (!form.password && Boolean(editing)) ||
                  !form.host ||
                  !form.username ||
                  !form.database_name
                }
                onClick={() => {
                  setFormMessage(null)
                  testDraftMutation.mutate()
                }}
              >
                {testDraftMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Test connection
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {editing ? 'Save changes' : 'Save connection'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={`Delete “${deleteTarget?.name ?? ''}”?`}
        description="This permanently removes the connection and its encrypted credentials. Active selections fall back to Chinook Demo."
        confirmLabel="Confirm delete"
        busy={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  )
}
