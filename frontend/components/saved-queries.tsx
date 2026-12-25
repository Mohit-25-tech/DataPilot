'use client'

import Link from 'next/link'
import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, Bookmark, Edit3, Loader2, Play, Plus, Search, Sparkles, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { ResultChart, ResultsTable } from '@/components/query-results'
import { resolveChartAxes } from '@/lib/charts'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { PageHeader } from '@/components/shared/page-header'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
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
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/components/ui/sonner'
import type { SavedChartType, SavedQueryExecuteResponse, SavedQueryRecord } from '@/lib/types'
import { formatNumber } from '@/lib/utils'

const CHART_TYPES: SavedChartType[] = ['table', 'kpi', 'bar', 'line', 'pie', 'scatter']

export function SavedQueries() {
  const queryClient = useQueryClient()
  const queries = useQuery({ queryKey: ['saved-queries'], queryFn: ({ signal }) => api.savedQueries(signal) })
  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })

  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<SavedQueryRecord | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [question, setQuestion] = useState('')
  const [sqlText, setSqlText] = useState('')
  const [connectionId, setConnectionId] = useState('demo')
  const [vizTarget, setVizTarget] = useState<SavedQueryRecord | null>(null)
  const [vizTitle, setVizTitle] = useState('')
  const [vizType, setVizType] = useState<SavedChartType>('bar')
  const [deleteTarget, setDeleteTarget] = useState<SavedQueryRecord | null>(null)
  const [execResults, setExecResults] = useState<Record<string, SavedQueryExecuteResponse>>({})
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const connectionNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const conn of connections.data || []) map.set(conn.id, conn.name)
    return map
  }, [connections.data])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    const rows = queries.data || []
    if (!term) return rows
    return rows.filter(
      item =>
        item.title.toLowerCase().includes(term) ||
        item.question.toLowerCase().includes(term) ||
        (item.description || '').toLowerCase().includes(term) ||
        (item.sql_text || '').toLowerCase().includes(term),
    )
  }, [queries.data, search])

  function openNew() {
    setEditing(null)
    setTitle('')
    setDescription('')
    setQuestion('')
    setSqlText('')
    setConnectionId('demo')
    setFormOpen(true)
    setNotice(null)
  }

  function openEdit(item: SavedQueryRecord) {
    setEditing(item)
    setTitle(item.title)
    setDescription(item.description || '')
    setQuestion(item.question)
    setSqlText(item.sql_text || '')
    setConnectionId(item.connection_id)
    setFormOpen(true)
    setNotice(null)
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      editing
        ? api.updateSavedQuery(editing.id, {
            title: title.trim(),
            description: description.trim() || null,
            question: question.trim(),
            sql_text: sqlText.trim() || null,
            connection_id: connectionId,
          })
        : api.createSavedQuery({
            title: title.trim(),
            description: description.trim() || null,
            question: question.trim(),
            sql_text: sqlText.trim() || null,
            connection_id: connectionId,
          }),
    onSuccess: async () => {
      setFormOpen(false)
      setEditing(null)
      const text = editing ? 'Saved query updated.' : 'Query saved.'
      setNotice({ kind: 'ok', text })
      toast.success(text)
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not save query.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteSavedQuery(id),
    onSuccess: async () => {
      setDeleteTarget(null)
      setNotice({ kind: 'ok', text: 'Saved query deleted.' })
      toast.success('Saved query deleted')
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
      await queryClient.invalidateQueries({ queryKey: ['visualizations'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not delete query.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const runMutation = useMutation({
    mutationFn: (id: string) => api.executeSavedQuery(id),
    onSuccess: result => {
      setExecResults(prev => ({ ...prev, [result.saved_query_id]: result }))
      if (result.status !== 'completed') {
        const text = result.error_message || `Query ended with status: ${result.status}`
        setNotice({ kind: 'error', text })
        toast.error(text)
      }
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Query execution failed.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const saveVizMutation = useMutation({
    mutationFn: () => {
      const target = vizTarget!
      const executed = execResults[target.id]?.result
      const axes = executed ? resolveChartAxes(executed, null, target.question) : null
      return api.createVisualization({
        saved_query_id: target.id,
        title: vizTitle.trim(),
        chart_type: vizType,
        ...(axes && executed && executed.columns.length >= 2 && axes.xIndex !== axes.yIndex
          ? { config: { x_key: axes.xName, y_key: axes.yName } }
          : {}),
      })
    },
    onSuccess: async () => {
      setVizTarget(null)
      setVizTitle('')
      setNotice({ kind: 'ok', text: 'Visualization saved. Add it to any personal dashboard.' })
      toast.success('Visualization saved')
      await queryClient.invalidateQueries({ queryKey: ['visualizations'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not save visualization.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    saveMutation.mutate()
  }

  const availableConnections = connections.data?.length
    ? connections.data
    : [{ id: 'demo', name: 'Chinook Demo' }]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Saved Queries"
        description="Reusable analytical queries. Every re-execution passes through current SQL guardrails and ownership checks."
        badge={queries.data ? <Badge>{queries.data.length} saved</Badge> : undefined}
        actions={
          <Button size="sm" onClick={openNew}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New saved query
          </Button>
        }
      />

      {(queries.data || []).length > 0 && (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="saved-search" className="sr-only">Search saved queries</label>
          <Input
            id="saved-search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Filter saved queries…"
            className="h-8 pl-8 text-xs"
          />
        </div>
      )}

      {notice && (
        <p
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={
            notice.kind === 'error'
              ? 'rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2 text-xs text-destructive'
              : 'rounded-md border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-foreground'
          }
        >
          {notice.text}
        </p>
      )}

      {queries.isPending ? (
        <div className="space-y-3">
          {[0, 1].map(i => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
      ) : queries.isError ? (
        <ErrorBanner
          title="Unable to load saved queries"
          message="Confirm the backend and application database are reachable."
          onRetry={() => void queries.refetch()}
        />
      ) : !filtered.length ? (
        <EmptyState
          icon={Bookmark}
          title={search.trim() ? 'No matching saved queries' : 'No saved queries yet'}
          description={
            search.trim()
              ? 'No saved queries matched your filter.'
              : 'Save a query from the AI Workspace, Query History, or create one directly.'
          }
          action={
            search.trim() ? (
              <Button size="sm" variant="outline" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : (
              <Button size="sm" onClick={openNew}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New saved query
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map(item => {
            const exec = execResults[item.id]
            const isRunning = runMutation.isPending && runMutation.variables === item.id
            const hasSql = Boolean(item.sql_text?.trim())
            const hasExecError = Boolean(exec && exec.status !== 'completed')
            const connectionMissing =
              connections.isSuccess && item.connection_id !== 'demo' && !connectionNames.has(item.connection_id)
            const connLabel =
              connectionNames.get(item.connection_id) ||
              (item.connection_id === 'demo' ? 'Chinook Demo' : connectionMissing ? 'Unavailable connection' : 'PostgreSQL')
            const runTitle = connectionMissing
              ? 'The database connection for this saved query is no longer available.'
              : !hasSql
                ? 'No SQL saved yet. Open in AI Workspace to generate SQL, or click Edit to add SQL.'
                : undefined
            const chartTitle = connectionMissing
              ? 'The database connection for this saved query is no longer available.'
              : !hasSql
                ? 'Add validated SQL before saving a chart.'
                : hasExecError
                  ? 'Fix or successfully re-run this query before saving a chart.'
                  : undefined
            const defaultVizType: SavedChartType =
              exec?.status === 'completed' && exec.result?.rows.length === 1 && exec.result.columns.length === 1
                ? 'kpi'
                : 'bar'
            return (
              <article key={item.id} className="space-y-3 rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-foreground">{item.title}</h2>
                      <Badge>{connLabel}</Badge>
                      {!hasSql && <Badge>Question only</Badge>}
                      <span className="text-[11px] text-muted-foreground">
                        Updated {new Date(item.updated_at).toLocaleDateString()}
                      </span>
                    </div>
                    {item.description && <p className="text-xs text-muted-foreground">{item.description}</p>}
                    <p className="pt-0.5 text-sm text-foreground">{item.question}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!hasSql && (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/app/workspace?q=${encodeURIComponent(item.question)}`}>
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                          Ask in Workspace
                        </Link>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={!hasSql || isRunning || connectionMissing}
                      title={runTitle}
                      onClick={() => runMutation.mutate(item.id)}
                    >
                      {isRunning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Run
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!hasSql || hasExecError || connectionMissing}
                      title={chartTitle}
                      onClick={() => {
                        setVizTarget(item)
                        setVizTitle(item.title)
                        setVizType(defaultVizType)
                      }}
                    >
                      <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                      Save chart
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openEdit(item)}>
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Delete ${item.title}`}
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {connectionMissing && (
                  <p role="note" className="rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-warning">
                    The referenced database connection is unavailable. Edit this query to select an active connection.
                  </p>
                )}

                {!hasSql && !connectionMissing && (
                  <p role="note" className="rounded-md border border-dashed border-border bg-surface-2/40 px-3 py-2 text-xs text-muted-foreground">
                    Run and Save chart require validated SQL. Open this question in AI Workspace to generate SQL, or click Edit to attach SQL.
                  </p>
                )}

                {hasSql && item.sql_text && <SqlCodeBlock sql={item.sql_text} label="Saved SQL" />}

                {exec && (
                  <div className="overflow-hidden rounded-lg border border-border bg-background/50">
                    <div className="flex items-center justify-between border-b border-border px-3.5 py-2 text-[11px]">
                      <StatusBadge status={exec.status} />
                      {exec.execution_latency_ms != null && (
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {formatNumber(exec.execution_latency_ms)} ms
                        </span>
                      )}
                    </div>
                    {exec.status === 'completed' && exec.result ? (
                      exec.result.rows.length === 1 && exec.result.columns.length === 1 ? (
                        <ResultChart kind="kpi" result={exec.result} />
                      ) : (
                        <ResultsTable result={exec.result} />
                      )
                    ) : (
                      <p role="alert" className="p-3.5 text-xs text-destructive">
                        {exec.error_message || exec.status}
                      </p>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {/* Create / Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.title}` : 'New saved query'}</DialogTitle>
            <DialogDescription>
              Saved SQL is always re-validated against current read-only guardrails when executed.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sq-title">Title</Label>
                <Input
                  id="sq-title"
                  required
                  maxLength={120}
                  value={title}
                  onChange={event => setTitle(event.target.value)}
                  placeholder="Monthly revenue"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sq-conn">Connection</Label>
                <Select value={connectionId} onValueChange={setConnectionId}>
                  <SelectTrigger id="sq-conn">
                    <SelectValue />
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
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sq-desc">Description (optional)</Label>
              <Input
                id="sq-desc"
                maxLength={1000}
                value={description}
                onChange={event => setDescription(event.target.value)}
                placeholder="Notes about this metric"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sq-question">Natural language question</Label>
              <Textarea
                id="sq-question"
                required
                rows={2}
                maxLength={2000}
                value={question}
                onChange={event => setQuestion(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sq-sql">SQL (required for Run &amp; Save chart)</Label>
              <Textarea
                id="sq-sql"
                rows={4}
                maxLength={10000}
                value={sqlText}
                onChange={event => setSqlText(event.target.value)}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Leave blank to save the question only; Run and Save chart stay disabled until validated SQL is attached.
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : 'Save query'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Save Visualization Dialog */}
      <Dialog open={Boolean(vizTarget)} onOpenChange={open => !open && setVizTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save visualization</DialogTitle>
            <DialogDescription>
              Create a reusable chart linked to “{vizTarget?.title}” for your personal dashboards.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="sq-viz-title">Chart title</Label>
              <Input
                id="sq-viz-title"
                maxLength={120}
                value={vizTitle}
                onChange={event => setVizTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sq-viz-type">Chart type</Label>
              <Select value={vizType} onValueChange={value => setVizType(value as SavedChartType)}>
                <SelectTrigger id="sq-viz-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHART_TYPES.map(type => (
                    <SelectItem key={type} value={type} className="capitalize">
                      {type}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVizTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={!vizTitle.trim() || saveVizMutation.isPending}
              onClick={() => saveVizMutation.mutate()}
            >
              {saveVizMutation.isPending ? 'Saving…' : 'Save chart'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={`Delete “${deleteTarget?.title ?? ''}”?`}
        description="This permanently removes the saved query and any visualizations linked to it."
        confirmLabel="Confirm delete"
        busy={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  )
}
