'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Edit3,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { ResultChart, ResultsTable } from '@/components/query-results'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmptyState } from '@/components/shared/empty-state'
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
import type { DashboardItemRecord, DashboardItemRefreshResult, DashboardRecord } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'

export function Dashboards() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [editingMeta, setEditingMeta] = useState(false)
  const [addChartOpen, setAddChartOpen] = useState(false)
  const [vizId, setVizId] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<DashboardRecord | null>(null)
  const [refreshData, setRefreshData] = useState<Record<string, DashboardItemRefreshResult>>({})
  const [refreshingItems, setRefreshingItems] = useState<Record<string, boolean>>({})
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const itemInFlightRef = useRef<Set<string>>(new Set())
  const activeDashboardRef = useRef<string | null>(null)
  const dashboardEpochRef = useRef(0)

  useEffect(() => {
    activeDashboardRef.current = selectedId
  }, [selectedId])

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('id')
    if (!id) return
    const timer = window.setTimeout(() => setSelectedId(id), 0)
    return () => window.clearTimeout(timer)
  }, [])

  function selectDashboard(id: string | null) {
    dashboardEpochRef.current += 1
    activeDashboardRef.current = id
    itemInFlightRef.current.clear()
    setRefreshingItems({})
    setRefreshData({})
    setSelectedId(id)
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('id', id)
    else url.searchParams.delete('id')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }

  function openAddChart() {
    setVizId('')
    setAddChartOpen(true)
  }

  const list = useQuery({ queryKey: ['dashboards'], queryFn: ({ signal }) => api.dashboards(signal) })
  const detail = useQuery({
    queryKey: ['dashboard', selectedId],
    queryFn: ({ signal }) => api.dashboard(selectedId!, signal),
    enabled: Boolean(selectedId),
  })
  const visualizations = useQuery({ queryKey: ['visualizations'], queryFn: ({ signal }) => api.visualizations(signal) })

  const createMutation = useMutation({
    mutationFn: () => api.createDashboard({ title: title.trim(), description: description.trim() || null }),
    onSuccess: async created => {
      setFormOpen(false)
      setTitle('')
      setDescription('')
      selectDashboard(created.id)
      setNotice({ kind: 'ok', text: 'Dashboard created.' })
      toast.success('Dashboard created')
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not create dashboard.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const updateMutation = useMutation({
    mutationFn: () => api.updateDashboard(selectedId!, { title: title.trim(), description: description.trim() || null }),
    onSuccess: async () => {
      setEditingMeta(false)
      setNotice({ kind: 'ok', text: 'Dashboard updated.' })
      toast.success('Dashboard updated')
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not update dashboard.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteDashboard(id),
    onSuccess: async (_d, id) => {
      if (selectedId === id) selectDashboard(null)
      setDeleteTarget(null)
      setNotice({ kind: 'ok', text: 'Dashboard deleted.' })
      toast.success('Dashboard deleted')
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not delete dashboard.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const addItemMutation = useMutation({
    mutationFn: () => api.addDashboardItem(selectedId!, { visualization_id: vizId, width: 'half' }),
    onSuccess: async () => {
      setVizId('')
      setAddChartOpen(false)
      setNotice({ kind: 'ok', text: 'Visualization added.' })
      toast.success('Visualization added')
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not add visualization.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => api.removeDashboardItem(selectedId!, itemId),
    onSuccess: async (_d, itemId) => {
      itemInFlightRef.current.delete(itemId)
      setRefreshingItems(prev => {
        if (!prev[itemId]) return prev
        const next = { ...prev }
        delete next[itemId]
        return next
      })
      setRefreshData(prev => {
        if (!(itemId in prev)) return prev
        const next = { ...prev }
        delete next[itemId]
        return next
      })
      toast.success('Widget removed')
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not remove item.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const reorderMutation = useMutation({
    mutationFn: (itemIds: string[]) => api.reorderDashboardItems(selectedId!, itemIds),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not reorder items.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  async function executeWidget(item: DashboardItemRecord) {
    const dashId = selectedId
    const epoch = dashboardEpochRef.current
    if (!dashId || refreshMutation.isPending || itemInFlightRef.current.has(item.id)) return
    itemInFlightRef.current.add(item.id)
    setRefreshingItems(prev => ({ ...prev, [item.id]: true }))
    try {
      if (!item.sql_text || !item.sql_text.trim()) {
        const noSql: DashboardItemRefreshResult = {
          item_id: item.id,
          visualization_id: item.visualization_id,
          status: 'failed',
          result: null,
          execution_latency_ms: null,
          error_code: 'NO_SQL',
          error_message: 'Visualization query has no SQL to run.',
        }
        if (activeDashboardRef.current === dashId && dashboardEpochRef.current === epoch) {
          setRefreshData(prev => ({ ...prev, [item.id]: noSql }))
        }
        return
      }
      const res = await api.executeSavedQuery(item.saved_query_id)
      if (activeDashboardRef.current !== dashId || dashboardEpochRef.current !== epoch) return
      setRefreshData(prev => ({
        ...prev,
        [item.id]: {
          item_id: item.id,
          visualization_id: item.visualization_id,
          status: res.status,
          result: res.result,
          execution_latency_ms: res.execution_latency_ms,
          error_code: res.error_code,
          error_message: res.error_message,
        },
      }))
    } catch (err) {
      if (activeDashboardRef.current !== dashId || dashboardEpochRef.current !== epoch) return
      const message = err instanceof ApiError ? err.message : 'Query could not be executed safely.'
      setRefreshData(prev => ({
        ...prev,
        [item.id]: {
          item_id: item.id,
          visualization_id: item.visualization_id,
          status: 'failed',
          result: null,
          execution_latency_ms: null,
          error_code: err instanceof ApiError ? err.code || 'EXECUTION_FAILED' : 'EXECUTION_FAILED',
          error_message: message,
        },
      }))
    } finally {
      itemInFlightRef.current.delete(item.id)
      if (activeDashboardRef.current === dashId && dashboardEpochRef.current === epoch) {
        setRefreshingItems(prev => {
          const next = { ...prev }
          delete next[item.id]
          return next
        })
      }
    }
  }

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshDashboard(selectedId!),
    onSuccess: payload => {
      if (activeDashboardRef.current !== payload.dashboard_id) return
      const mapped: Record<string, DashboardItemRefreshResult> = {}
      let failedCount = 0
      for (const item of payload.items) {
        mapped[item.item_id] = item
        if (item.status !== 'completed') failedCount += 1
      }
      setRefreshData(mapped)
      if (failedCount > 0) {
        const text = `Dashboard refreshed with ${failedCount} failed widget${failedCount === 1 ? '' : 's'}.`
        setNotice({ kind: 'error', text })
        toast.warning(text)
      } else {
        setNotice({ kind: 'ok', text: 'Dashboard refreshed.' })
        toast.success('Dashboard refreshed')
      }
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not refresh dashboard.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  function moveItem(index: number, delta: number) {
    const items = detail.data?.items || []
    const target = index + delta
    if (target < 0 || target >= items.length) return
    const next = [...items]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    reorderMutation.mutate(next.map(item => item.id))
  }

  function handleCreate(event: FormEvent) {
    event.preventDefault()
    createMutation.mutate()
  }

  function handleUpdate(event: FormEvent) {
    event.preventDefault()
    updateMutation.mutate()
  }

  if (selectedId) {
    const active = detail.data
    const savedVizList = visualizations.data || []
    const hasVisualizations = savedVizList.length > 0
    return (
      <div className="space-y-5">
        <div>
          <button
            type="button"
            onClick={() => {
              selectDashboard(null)
              setEditingMeta(false)
              setRefreshData({})
              setNotice(null)
            }}
            className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All dashboards
          </button>

          <PageHeader
            title={active?.title || 'Loading…'}
            description={active?.description || undefined}
            badge={active ? <Badge>{active.items.length} widget{active.items.length === 1 ? '' : 's'}</Badge> : undefined}
            actions={
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setTitle(active?.title || '')
                    setDescription(active?.description || '')
                    setEditingMeta(true)
                  }}
                >
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit details
                </Button>
                <Button size="sm" variant="outline" onClick={openAddChart}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add chart
                </Button>
                <Button
                  size="sm"
                  disabled={refreshMutation.isPending || !(active?.items.length)}
                  onClick={() => refreshMutation.mutate()}
                >
                  {refreshMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Refresh data
                </Button>
              </>
            }
          />
        </div>

        {notice && (
          <p
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={
              notice.kind === 'error'
                ? 'rounded-md border border-warning/35 bg-warning/10 px-3.5 py-2 text-xs text-warning'
                : 'rounded-md border border-success/35 bg-success/10 px-3.5 py-2 text-xs text-foreground'
            }
          >
            {notice.text}
          </p>
        )}

        {detail.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1].map(i => <Skeleton key={i} className="h-64 w-full" />)}
          </div>
        ) : detail.isError ? (
          <ErrorBanner
            title="Could not load dashboard"
            message="Confirm this dashboard exists and the backend is reachable."
            onRetry={() => void detail.refetch()}
          />
        ) : !(active?.items.length) ? (
          <EmptyState
            icon={LayoutGrid}
            title="No widgets yet"
            description="Save a visualization from the AI Workspace or Saved Queries, then add it to this dashboard."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={openAddChart}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add chart
                </Button>
                {!hasVisualizations && !visualizations.isPending && (
                  <Button size="sm" variant="outline" asChild>
                    <Link href="/app/workspace">Open AI Workspace</Link>
                  </Button>
                )}
              </div>
            }
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {active.items.map((item, index) => {
              const live = refreshData[item.id]
              const itemBusy = Boolean(refreshingItems[item.id]) || refreshMutation.isPending
              return (
                <article
                  key={item.id}
                  data-widget-id={item.id}
                  className={cn(
                    'flex flex-col overflow-hidden rounded-lg border border-border bg-card',
                    item.width === 'full' && 'lg:col-span-2',
                  )}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-foreground">{item.visualization_title}</h2>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {item.chart_type} · {item.connection_id === 'demo' ? 'Chinook Demo' : 'PostgreSQL'}
                        {live?.execution_latency_ms != null ? ` · ${formatNumber(live.execution_latency_ms)} ms` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {live && !itemBusy && <StatusBadge status={live.status} showIcon={false} />}
                      <button
                        type="button"
                        className="icon-button !h-7 !w-7"
                        aria-label={`Refresh ${item.visualization_title}`}
                        title="Execute this chart"
                        disabled={itemBusy}
                        onClick={() => void executeWidget(item)}
                      >
                        {refreshingItems[item.id] ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-button !h-7 !w-7"
                        aria-label={`Move ${item.visualization_title} up`}
                        disabled={index === 0 || reorderMutation.isPending}
                        onClick={() => moveItem(index, -1)}
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button !h-7 !w-7"
                        aria-label={`Move ${item.visualization_title} down`}
                        disabled={index === active.items.length - 1 || reorderMutation.isPending}
                        onClick={() => moveItem(index, 1)}
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button !h-7 !w-7"
                        aria-label={`Remove ${item.visualization_title}`}
                        onClick={() => removeItemMutation.mutate(item.id)}
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="flex-1">
                    {itemBusy ? (
                      <div className="p-5" data-testid={`widget-loading-${item.id}`}>
                        <Skeleton className="h-44 w-full" />
                      </div>
                    ) : !live ? (
                      <div className="flex min-h-[180px] flex-col items-center justify-center gap-3 px-6 py-8 text-center text-xs text-muted-foreground">
                        <span>Click Refresh on this chart or Refresh data above to execute through current SQL guardrails.</span>
                        <Button size="sm" variant="outline" onClick={() => void executeWidget(item)}>
                          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Execute chart
                        </Button>
                      </div>
                    ) : live.status === 'completed' && live.result ? (
                      !live.result.rows.length ? (
                        <div className="flex min-h-[180px] items-center justify-center px-6 py-8 text-center text-xs text-muted-foreground">
                          No rows matched this query.
                        </div>
                      ) : item.chart_type === 'table' ? (
                        <ResultsTable result={live.result} />
                      ) : (
                        <ResultChart
                          kind={item.chart_type}
                          result={live.result}
                          question={item.question}
                          recommendation={
                            item.config?.x_key || item.config?.y_key
                              ? {
                                  type: item.chart_type,
                                  x_key: item.config.x_key ?? null,
                                  y_key: item.config.y_key ?? null,
                                  reason: '',
                                  compatible_types: [],
                                }
                              : null
                          }
                        />
                      )
                    ) : (
                      <div className="p-4">
                        <ErrorBanner
                          title={live.status === 'connection_unavailable' ? 'Connection unavailable' : 'Widget execution failed'}
                          message={live.error_message || `Query ended with status: ${live.status}`}
                          onRetry={() => void executeWidget(item)}
                        />
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {/* Edit Dashboard Details Dialog */}
        <Dialog open={editingMeta} onOpenChange={setEditingMeta}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit dashboard details</DialogTitle>
              <DialogDescription>Update the title and optional description for this dashboard.</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleUpdate} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="dash-edit-title">Title</Label>
                <Input id="dash-edit-title" required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dash-edit-desc">Description (optional)</Label>
                <Input id="dash-edit-desc" maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditingMeta(false)}>Cancel</Button>
                <Button type="submit" disabled={!title.trim() || updateMutation.isPending}>
                  {updateMutation.isPending ? 'Saving…' : 'Save'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Add Visualization Dialog */}
        <Dialog open={addChartOpen} onOpenChange={open => { setAddChartOpen(open); if (!open) setVizId('') }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add saved visualization</DialogTitle>
              <DialogDescription>Choose a saved chart to pin to this dashboard.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-1">
              {visualizations.isPending ? (
                <div className="space-y-2">
                  <Skeleton className="h-9 w-full" />
                  <p className="text-[11px] text-muted-foreground">Loading saved visualizations…</p>
                </div>
              ) : visualizations.isError ? (
                <ErrorBanner
                  title="Could not load visualizations"
                  message="Check that the backend is reachable and retry."
                  onRetry={() => void visualizations.refetch()}
                />
              ) : !hasVisualizations ? (
                <div className="space-y-3 rounded-md border border-dashed border-border bg-surface-2/40 p-4">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-foreground">No saved visualizations yet</p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Execute a query in AI Workspace and click Save visualization, or attach SQL and save a chart in Saved Queries first.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" asChild>
                      <Link href="/app/workspace">Open AI Workspace</Link>
                    </Button>
                    <Button size="sm" variant="outline" asChild>
                      <Link href="/app/saved">Go to Saved Queries</Link>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="dash-viz-select">Visualization</Label>
                  <Select value={vizId} onValueChange={setVizId}>
                    <SelectTrigger id="dash-viz-select" aria-label="Select visualization">
                      <SelectValue placeholder="Choose a saved chart…" />
                    </SelectTrigger>
                    <SelectContent>
                      {savedVizList.map(v => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.title} ({v.chart_type})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAddChartOpen(false)}>Cancel</Button>
              <Button
                disabled={!hasVisualizations || !vizId || visualizations.isPending || addItemMutation.isPending}
                onClick={() => addItemMutation.mutate()}
              >
                {addItemMutation.isPending ? 'Adding…' : 'Add chart'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Personal Dashboards"
        description="Organize saved visualizations into private dashboards. Refreshing re-runs queries safely with bounded concurrency."
        badge={list.data ? <Badge>{list.data.length} total</Badge> : undefined}
        actions={
          <Button
            size="sm"
            onClick={() => {
              setTitle('')
              setDescription('')
              setFormOpen(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New dashboard
          </Button>
        }
      />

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

      {list.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-36 w-full" />)}
        </div>
      ) : list.isError ? (
        <ErrorBanner
          title="Unable to load dashboards"
          message="Confirm the backend and Phase 12 migration are ready."
          onRetry={() => void list.refetch()}
        />
      ) : !(list.data || []).length ? (
        <EmptyState
          icon={LayoutGrid}
          title="No dashboards yet"
          description="Create a personal dashboard to organize your saved visualizations."
          action={
            <Button size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New dashboard
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {(list.data || []).map(dash => (
            <article key={dash.id} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 transition-colors hover:border-border-strong">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <h2 className="truncate text-sm font-semibold text-foreground">{dash.title}</h2>
                  {dash.description && <p className="line-clamp-2 text-xs text-muted-foreground">{dash.description}</p>}
                </div>
                <Badge>{dash.item_count} widget{dash.item_count === 1 ? '' : 's'}</Badge>
              </div>
              <div className="text-[11px] text-muted-foreground">
                Updated {new Date(dash.updated_at).toLocaleDateString()}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3">
                <Button size="sm" onClick={() => selectDashboard(dash.id)}>
                  Open dashboard
                </Button>
                <button
                  type="button"
                  className="icon-button !h-8 !w-8"
                  aria-label={`Delete ${dash.title}`}
                  onClick={() => setDeleteTarget(dash)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Create Dashboard Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create dashboard</DialogTitle>
            <DialogDescription>Give your personal dashboard a clear title and optional summary.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="dash-new-title">Title</Label>
              <Input
                id="dash-new-title"
                required
                maxLength={120}
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="Weekly Revenue"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dash-new-desc">Description (optional)</Label>
              <Input
                id="dash-new-desc"
                maxLength={1000}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Core revenue and customer trends"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating…' : 'Create'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={open => !open && setDeleteTarget(null)}
        title={`Delete “${deleteTarget?.title ?? ''}”?`}
        description="This deletes the dashboard layout. Your saved queries and visualizations will remain in your library."
        confirmLabel="Confirm delete"
        busy={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  )
}
