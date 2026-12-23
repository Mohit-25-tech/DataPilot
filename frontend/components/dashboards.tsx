'use client'

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, ArrowUp, LayoutGrid, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { ResultChart, ResultsTable } from '@/components/query-results'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { DashboardItemRefreshResult } from '@/lib/types'

export function Dashboards() {
  const queryClient = useQueryClient()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [editingMeta, setEditingMeta] = useState(false)
  const [vizId, setVizId] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [refreshData, setRefreshData] = useState<Record<string, DashboardItemRefreshResult>>({})
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const list = useQuery({ queryKey: ['dashboards'], queryFn: ({ signal }) => api.dashboards(signal) })
  const detail = useQuery({ queryKey: ['dashboard', selectedId], queryFn: ({ signal }) => api.dashboard(selectedId!, signal), enabled: Boolean(selectedId) })
  const visualizations = useQuery({ queryKey: ['visualizations'], queryFn: ({ signal }) => api.visualizations(signal) })

  const createMutation = useMutation({
    mutationFn: () => api.createDashboard({ title: title.trim(), description: description.trim() || null }),
    onSuccess: async created => {
      setFormOpen(false); setTitle(''); setDescription(''); setSelectedId(created.id)
      setNotice({ kind: 'ok', text: 'Dashboard created.' })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not create dashboard.' }),
  })

  const updateMutation = useMutation({
    mutationFn: () => api.updateDashboard(selectedId!, { title: title.trim(), description: description.trim() || null }),
    onSuccess: async () => {
      setEditingMeta(false)
      setNotice({ kind: 'ok', text: 'Dashboard updated.' })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not update dashboard.' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteDashboard(id),
    onSuccess: async (_d, id) => {
      if (selectedId === id) setSelectedId(null)
      setConfirmDelete(null)
      setNotice({ kind: 'ok', text: 'Dashboard deleted.' })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not delete dashboard.' }),
  })

  const addItemMutation = useMutation({
    mutationFn: () => api.addDashboardItem(selectedId!, { visualization_id: vizId, width: 'half' }),
    onSuccess: async () => {
      setVizId('')
      setNotice({ kind: 'ok', text: 'Visualization added.' })
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not add visualization.' }),
  })

  const removeItemMutation = useMutation({
    mutationFn: (itemId: string) => api.removeDashboardItem(selectedId!, itemId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
      await queryClient.invalidateQueries({ queryKey: ['dashboards'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not remove item.' }),
  })

  const reorderMutation = useMutation({
    mutationFn: (itemIds: string[]) => api.reorderDashboardItems(selectedId!, itemIds),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['dashboard', selectedId] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not reorder items.' }),
  })

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshDashboard(selectedId!),
    onSuccess: payload => {
      const mapped: Record<string, DashboardItemRefreshResult> = {}
      for (const item of payload.items) mapped[item.item_id] = item
      setRefreshData(mapped)
      setNotice({ kind: 'ok', text: 'Dashboard refreshed.' })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not refresh dashboard.' }),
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

  if (selectedId) {
    const active = detail.data
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <button type="button" onClick={() => { setSelectedId(null); setEditingMeta(false); setRefreshData({}) }} className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft size={14} /> All dashboards
            </button>
            <h1 className="page-title">{active?.title || 'Loading…'}</h1>
            {active?.description && <p className="page-subtitle">{active.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => { setTitle(active?.title || ''); setDescription(active?.description || ''); setEditingMeta(true) }}>Edit details</Button>
            <Button size="sm" disabled={refreshMutation.isPending || !(active?.items.length)} onClick={() => refreshMutation.mutate()}>
              {refreshMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Refresh data
            </Button>
          </div>
        </div>

        {notice && <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-xs ${notice.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>{notice.text}</p>}

        {editingMeta && (
          <section className="panel p-5">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs font-semibold">Title<input maxLength={120} value={title} onChange={e => setTitle(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
              <label className="text-xs font-semibold">Description<input maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditingMeta(false)}>Cancel</Button>
              <Button size="sm" disabled={!title.trim() || updateMutation.isPending} onClick={() => updateMutation.mutate()}>Save</Button>
            </div>
          </section>
        )}

        <section className="panel flex flex-wrap items-end gap-3 p-4">
          <label className="min-w-56 flex-1 text-xs font-semibold">
            Add saved visualization
            <select aria-label="Select visualization" value={vizId} onChange={e => setVizId(e.target.value)} className="mt-1.5 h-9 w-full rounded-lg border border-border bg-background px-3 text-xs outline-none focus:border-primary">
              <option value="">Choose a saved chart…</option>
              {(visualizations.data || []).map(v => <option key={v.id} value={v.id}>{v.title} ({v.chart_type})</option>)}
            </select>
          </label>
          <Button size="sm" disabled={!vizId || addItemMutation.isPending} onClick={() => addItemMutation.mutate()}><Plus size={14} /> Add</Button>
        </section>

        {detail.isPending ? (
          <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <div key={i} className="skeleton h-64" />)}</div>
        ) : !(active?.items.length) ? (
          <div className="panel p-12 text-center text-sm text-muted-foreground">No visualizations added yet. Save a chart from Saved Queries or AI Workspace, then add it above.</div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            {active.items.map((item, index) => {
              const live = refreshData[item.id]
              return (
                <article key={item.id} className={`panel overflow-hidden ${item.width === 'full' ? 'lg:col-span-2' : ''}`}>
                  <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold">{item.visualization_title}</h2>
                      <p className="truncate text-[11px] text-muted-foreground">{item.chart_type} · {item.connection_id === 'demo' ? 'Chinook Demo' : 'PostgreSQL'}</p>
                    </div>
                    <div className="flex flex-none items-center gap-1">
                      <button type="button" className="icon-button" aria-label={`Move ${item.visualization_title} up`} disabled={index === 0 || reorderMutation.isPending} onClick={() => moveItem(index, -1)}><ArrowUp size={13} /></button>
                      <button type="button" className="icon-button" aria-label={`Move ${item.visualization_title} down`} disabled={index === active.items.length - 1 || reorderMutation.isPending} onClick={() => moveItem(index, 1)}><ArrowDown size={13} /></button>
                      <button type="button" className="icon-button" aria-label={`Remove ${item.visualization_title}`} onClick={() => removeItemMutation.mutate(item.id)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                  <div className="p-2">
                    {!live ? (
                      <div className="p-10 text-center text-xs text-muted-foreground">Click Refresh data to execute this chart through current guardrails.</div>
                    ) : live.status === 'completed' && live.result ? (
                      item.chart_type === 'table' ? <ResultsTable result={live.result} /> : <ResultChart kind={item.chart_type} result={live.result} />
                    ) : (
                      <div className="p-8 text-center text-xs text-rose-300">{live.error_message || live.status}</div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="eyebrow mb-3 flex items-center gap-2"><LayoutGrid size={12} /> PERSONAL WORKSPACE</div>
          <h1 className="page-title">Personal dashboards.</h1>
          <p className="page-subtitle">Combine saved visualizations into private dashboards. Refreshing re-runs each query safely with bounded concurrency.</p>
        </div>
        <Button onClick={() => { setFormOpen(true); setTitle(''); setDescription('') }}><Plus size={15} /> New dashboard</Button>
      </div>

      {notice && <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-xs ${notice.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>{notice.text}</p>}

      {formOpen && (
        <section className="panel p-6">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-sm font-semibold">Create dashboard</h2>
            <button type="button" className="icon-button" aria-label="Close form" onClick={() => setFormOpen(false)}><X size={15} /></button>
          </div>
          <form onSubmit={handleCreate} className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="text-xs font-semibold">Title<input required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} placeholder="Weekly Revenue" className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            <label className="text-xs font-semibold">Description (optional)<input maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            <div className="flex justify-end gap-2 md:col-span-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createMutation.isPending}>{createMutation.isPending ? 'Creating…' : 'Create'}</Button>
            </div>
          </form>
        </section>
      )}

      {list.isPending ? (
        <div className="grid gap-4 md:grid-cols-2">{[0, 1].map(i => <div key={i} className="skeleton h-36" />)}</div>
      ) : list.isError ? (
        <div className="panel p-10 text-center text-sm text-muted-foreground">Unable to load dashboards.</div>
      ) : !(list.data || []).length ? (
        <div className="panel p-12 text-center">
          <LayoutGrid className="mx-auto text-muted-foreground" size={24} />
          <p className="mt-3 text-sm font-semibold">No dashboards yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Create a personal dashboard to organize your saved visualizations.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {(list.data || []).map(dash => (
            <article key={dash.id} className="panel flex flex-col gap-4 p-6">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold">{dash.title}</h2>
                  {dash.description && <p className="mt-1 text-xs text-muted-foreground">{dash.description}</p>}
                </div>
                <Badge>{dash.item_count} chart{dash.item_count === 1 ? '' : 's'}</Badge>
              </div>
              <div className="mt-auto flex items-center gap-2">
                <Button size="sm" onClick={() => setSelectedId(dash.id)}>Open dashboard</Button>
                {confirmDelete === dash.id ? (
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                    <Button size="sm" className="bg-rose-600 text-white hover:bg-rose-500" onClick={() => deleteMutation.mutate(dash.id)}>Confirm</Button>
                  </div>
                ) : (
                  <button type="button" className="icon-button ml-auto" aria-label={`Delete ${dash.title}`} onClick={() => setConfirmDelete(dash.id)}><Trash2 size={14} /></button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
