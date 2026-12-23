'use client'

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Database,
  Edit3,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useActiveConnection } from '@/components/providers'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ConnectionSummary, TlsMode } from '@/lib/types'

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

function statusBadge(status: ConnectionSummary['last_status']) {
  if (status === 'connected') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
  if (status === 'failed') return 'border-rose-500/30 bg-rose-500/10 text-rose-300'
  return 'border-amber-500/30 bg-amber-500/10 text-amber-300'
}

export function Connections() {
  const queryClient = useQueryClient()
  const { activeConnectionId, setActiveConnectionId } = useActiveConnection()
  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ConnectionSummary | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [formMessage, setFormMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [cardStatus, setCardStatus] = useState<Record<string, { kind: 'ok' | 'error'; text: string }>>({})

  function openAdd() {
    setEditing(null)
    setForm(EMPTY_FORM)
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
    setFormMessage(null)
    setFormOpen(true)
  }

  const testDraftMutation = useMutation({
    mutationFn: () => api.testConnection({
      db_type: 'postgresql',
      host: form.host.trim(),
      port: Number(form.port) || 5432,
      database_name: form.database_name.trim(),
      username: form.username.trim(),
      password: form.password,
      tls_mode: form.tls_mode,
    }),
    onSuccess: result => setFormMessage({
      kind: result.ok ? 'ok' : 'error',
      text: result.ok && result.latency_ms != null ? `${result.message} (${result.latency_ms.toFixed(0)} ms)` : result.message,
    }),
    onError: err => setFormMessage({ kind: 'error', text: err instanceof ApiError ? err.message : 'Connection test failed.' }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      const port = Number(form.port)
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ApiError('Port must be between 1 and 65535.', 400)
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
    },
    onError: err => setFormMessage({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save connection.' }),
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
      await queryClient.invalidateQueries({ queryKey: ['connections'] })
    },
    onError: (err, id) => {
      setCardStatus(previous => ({
        ...previous,
        [id]: { kind: 'error', text: err instanceof ApiError ? err.message : 'Connection test failed.' },
      }))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id),
    onSuccess: async (_data, id) => {
      if (activeConnectionId === id) setActiveConnectionId('demo')
      setConfirmDelete(null)
      await queryClient.invalidateQueries({ queryKey: ['connections'] })
    },
    onError: (err, id) => {
      setCardStatus(previous => ({
        ...previous,
        [id]: { kind: 'error', text: err instanceof ApiError ? err.message : 'Could not delete connection.' },
      }))
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setFormMessage(null)
    saveMutation.mutate()
  }

  const items = connections.data || []

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <div className="eyebrow mb-3 flex items-center gap-2"><PlugZap size={12} /> DATA SOURCES</div>
          <h1 className="page-title">Database connections.</h1>
          <p className="page-subtitle">Manage your read-only PostgreSQL sources alongside the Chinook demo database. Passwords are encrypted at rest and never returned.</p>
        </div>
        <Button onClick={openAdd}><Plus size={16} /> Add PostgreSQL source</Button>
      </div>

      {formOpen && (
        <section className="panel p-6" aria-label={editing ? 'Edit connection' : 'Add connection'}>
          <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
            <div>
              <h2 className="text-base font-semibold">{editing ? `Edit ${editing.name}` : 'New PostgreSQL connection'}</h2>
              <p className="mt-1 text-xs text-muted-foreground">TLS is required. Private, loopback, reserved, and application-database hosts are blocked.</p>
            </div>
            <button type="button" className="icon-button" aria-label="Close connection form" onClick={() => { setFormOpen(false); setFormMessage(null) }}><X size={16} /></button>
          </div>
          <form onSubmit={handleSubmit} className="mt-6 grid gap-4 md:grid-cols-2">
            <label className="block text-xs font-semibold">
              Connection name
              <input required maxLength={80} value={form.name} onChange={e => setForm(s => ({ ...s, name: e.target.value }))} placeholder="Sales Warehouse" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <label className="block text-xs font-semibold">
              Database type
              <input disabled value="PostgreSQL (read-only)" className="mt-2 h-10 w-full rounded-lg border border-border bg-secondary px-3 text-sm text-muted-foreground" />
            </label>
            <label className="block text-xs font-semibold">
              Host
              <input required maxLength={253} value={form.host} onChange={e => setForm(s => ({ ...s, host: e.target.value }))} placeholder="db.example.com" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold">
                Port
                <input required type="number" min={1} max={65535} value={form.port} onChange={e => setForm(s => ({ ...s, port: e.target.value }))} className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
              </label>
              <label className="block text-xs font-semibold">
                TLS mode
                <select value={form.tls_mode} onChange={e => setForm(s => ({ ...s, tls_mode: e.target.value as TlsMode }))} className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary">
                  <option value="require">require</option>
                  <option value="verify-ca">verify-ca</option>
                  <option value="verify-full">verify-full</option>
                </select>
              </label>
            </div>
            <label className="block text-xs font-semibold">
              Database name
              <input required maxLength={128} value={form.database_name} onChange={e => setForm(s => ({ ...s, database_name: e.target.value }))} placeholder="analytics" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <label className="block text-xs font-semibold">
              Username
              <input required maxLength={128} autoComplete="off" value={form.username} onChange={e => setForm(s => ({ ...s, username: e.target.value }))} placeholder="datapilot_ro" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <label className="block text-xs font-semibold">
              {editing ? 'New password (leave blank to keep existing)' : 'Password'}
              <input type="password" required={!editing} autoComplete="new-password" maxLength={512} value={form.password} onChange={e => setForm(s => ({ ...s, password: e.target.value }))} placeholder={editing ? '••••••••' : 'Read-only role password'} className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <label className="block text-xs font-semibold">
              Allowed schemas (comma-separated)
              <input value={form.allowed_schemas} onChange={e => setForm(s => ({ ...s, allowed_schemas: e.target.value }))} placeholder="public" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>
            <label className="block text-xs font-semibold md:col-span-2">
              Allowed tables (optional allowlist, comma-separated)
              <input value={form.allowed_tables} onChange={e => setForm(s => ({ ...s, allowed_tables: e.target.value }))} placeholder="Leave blank to expose all tables in allowed schemas" className="mt-2 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" />
            </label>

            {formMessage && (
              <p role={formMessage.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border p-3 text-xs md:col-span-2 ${formMessage.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>
                {formMessage.text}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 pt-2 md:col-span-2">
              <Button type="button" variant="outline" disabled={testDraftMutation.isPending || (!form.password && Boolean(editing)) || !form.host || !form.username || !form.database_name} onClick={() => { setFormMessage(null); testDraftMutation.mutate() }}>
                {testDraftMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Test connection
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} {editing ? 'Save changes' : 'Save connection'}
              </Button>
            </div>
          </form>
        </section>
      )}

      {connections.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">{[0, 1].map(i => <div key={i} className="skeleton h-44" />)}</div>
      ) : connections.isError ? (
        <div className="panel p-8 text-center text-sm text-muted-foreground">Unable to load connections. Confirm the backend is running.</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map(item => {
            const active = activeConnectionId === item.id
            const note = cardStatus[item.id]
            return (
              <article key={item.id} className={`panel flex flex-col gap-4 p-6 ${active ? 'border-primary/60' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-primary/10 text-primary"><Database size={18} /></div>
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold">{item.name}</h2>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.is_demo ? 'Built-in SQLite demo' : `PostgreSQL · ${item.host}:${item.port}/${item.database_name}`}</p>
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-2">
                    {active && <Badge className="border-primary/40 bg-primary/10 text-primary"><CheckCircle2 size={11} /> Active</Badge>}
                    <Badge className={statusBadge(item.last_status)}>{item.last_status}</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background/40 p-3 text-[11px]">
                  <div><span className="text-muted-foreground">TLS:</span> <span className="font-medium">{item.tls_mode || 'Local file'}</span></div>
                  <div><span className="text-muted-foreground">Credential rev:</span> <span className="font-medium">{item.is_demo ? '—' : `v${item.credential_version}`}</span></div>
                  <div className="col-span-2 truncate"><span className="text-muted-foreground">Schemas:</span> <span className="font-medium">{item.is_demo ? 'Chinook allowlist' : item.allowed_schemas.join(', ')}</span></div>
                  {!item.is_demo && item.allowed_tables.length > 0 && (
                    <div className="col-span-2 truncate"><span className="text-muted-foreground">Tables:</span> <span className="font-medium">{item.allowed_tables.join(', ')}</span></div>
                  )}
                </div>

                {note && (
                  <p role={note.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3 py-2 text-xs ${note.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>
                    {note.text}
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                  <Button size="sm" variant={active ? 'outline' : 'default'} disabled={active} onClick={() => setActiveConnectionId(item.id)}>
                    {active ? 'Selected' : 'Use for analytics'}
                  </Button>
                  <Button size="sm" variant="outline" disabled={testSavedMutation.isPending && testSavedMutation.variables === item.id} onClick={() => testSavedMutation.mutate(item.id)}>
                    {testSavedMutation.isPending && testSavedMutation.variables === item.id ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Test
                  </Button>
                  {!item.is_demo && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => openEdit(item)}><Edit3 size={13} /> Edit</Button>
                      {confirmDelete === item.id ? (
                        <div className="ml-auto flex items-center gap-2">
                          <Button size="sm" variant="outline" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                          <Button size="sm" className="bg-rose-600 text-white hover:bg-rose-500" disabled={deleteMutation.isPending} onClick={() => deleteMutation.mutate(item.id)}>Confirm delete</Button>
                        </div>
                      ) : (
                        <button type="button" className="icon-button ml-auto" aria-label={`Delete ${item.name}`} onClick={() => setConfirmDelete(item.id)}><Trash2 size={15} /></button>
                      )}
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <section className="panel p-5 text-xs leading-6 text-muted-foreground">
        <div className="flex items-center gap-2 font-semibold text-foreground"><ShieldCheck size={15} className="text-primary" /> Security model</div>
        <p className="mt-2">Connect using a dedicated PostgreSQL role granted <strong>SELECT only</strong> on approved schemas and tables. Every query runs inside a read-only transaction with statement timeout, row limit, and SQLGlot AST validation. Credentials are encrypted with AES-256-GCM bound to your account and never exposed to browsers, logs, LLM prompts, or MCP outputs.</p>
      </section>
    </div>
  )
}
