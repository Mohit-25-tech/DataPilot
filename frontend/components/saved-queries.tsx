'use client'

import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, Bookmark, Edit3, Loader2, Play, Plus, Trash2, X } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { ResultChart, ResultsTable } from '@/components/query-results'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { SavedChartType, SavedQueryExecuteResponse, SavedQueryRecord } from '@/lib/types'

const CHART_TYPES: SavedChartType[] = ['table', 'kpi', 'bar', 'line', 'pie', 'scatter']

export function SavedQueries() {
  const queryClient = useQueryClient()
  const queries = useQuery({ queryKey: ['saved-queries'], queryFn: ({ signal }) => api.savedQueries(signal) })
  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })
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
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [execResults, setExecResults] = useState<Record<string, SavedQueryExecuteResponse>>({})
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  function openNew() {
    setEditing(null)
    setTitle(''); setDescription(''); setQuestion(''); setSqlText(''); setConnectionId('demo')
    setFormOpen(true); setNotice(null)
  }

  function openEdit(item: SavedQueryRecord) {
    setEditing(item)
    setTitle(item.title)
    setDescription(item.description || '')
    setQuestion(item.question)
    setSqlText(item.sql_text || '')
    setConnectionId(item.connection_id)
    setFormOpen(true); setNotice(null)
  }

  const saveMutation = useMutation({
    mutationFn: () => editing
      ? api.updateSavedQuery(editing.id, { title: title.trim(), description: description.trim() || null, question: question.trim(), sql_text: sqlText.trim() || null, connection_id: connectionId })
      : api.createSavedQuery({ title: title.trim(), description: description.trim() || null, question: question.trim(), sql_text: sqlText.trim() || null, connection_id: connectionId }),
    onSuccess: async () => {
      setFormOpen(false); setEditing(null)
      setNotice({ kind: 'ok', text: editing ? 'Saved query updated.' : 'Query saved.' })
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save query.' }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteSavedQuery(id),
    onSuccess: async () => {
      setConfirmDelete(null)
      setNotice({ kind: 'ok', text: 'Saved query deleted.' })
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
      await queryClient.invalidateQueries({ queryKey: ['visualizations'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not delete query.' }),
  })

  const runMutation = useMutation({
    mutationFn: (id: string) => api.executeSavedQuery(id),
    onSuccess: result => {
      setExecResults(prev => ({ ...prev, [result.saved_query_id]: result }))
      if (result.status !== 'completed') {
        setNotice({ kind: 'error', text: result.error_message || `Query ended with status: ${result.status}` })
      }
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Query execution failed.' }),
  })

  const saveVizMutation = useMutation({
    mutationFn: () => api.createVisualization({ saved_query_id: vizTarget!.id, title: vizTitle.trim(), chart_type: vizType }),
    onSuccess: async () => {
      setVizTarget(null); setVizTitle('')
      setNotice({ kind: 'ok', text: 'Visualization saved. Add it to any personal dashboard.' })
      await queryClient.invalidateQueries({ queryKey: ['visualizations'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save visualization.' }),
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    saveMutation.mutate()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="eyebrow mb-3 flex items-center gap-2"><Bookmark size={12} /> PERSONAL WORKSPACE</div>
          <h1 className="page-title">Saved queries.</h1>
          <p className="page-subtitle">Organize reusable analytical queries. Every re-execution is re-validated against current SQL guardrails and connection ownership.</p>
        </div>
        <Button onClick={openNew}><Plus size={15} /> New saved query</Button>
      </div>

      {notice && (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-xs ${notice.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>
          {notice.text}
        </p>
      )}

      {formOpen && (
        <section className="panel p-6">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-sm font-semibold">{editing ? `Edit ${editing.title}` : 'Save a query'}</h2>
            <button type="button" className="icon-button" aria-label="Close form" onClick={() => setFormOpen(false)}><X size={15} /></button>
          </div>
          <form onSubmit={handleSubmit} className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="block text-xs font-semibold">Title<input required maxLength={120} value={title} onChange={e => setTitle(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            <label className="block text-xs font-semibold">Connection<select value={connectionId} onChange={e => setConnectionId(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary">{(connections.data || [{ id: 'demo', name: 'Chinook Demo' }]).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="block text-xs font-semibold md:col-span-2">Description (optional)<input maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            <label className="block text-xs font-semibold md:col-span-2">Natural language question<textarea required rows={2} maxLength={2000} value={question} onChange={e => setQuestion(e.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background p-3 text-sm outline-none focus:border-primary" /></label>
            <label className="block text-xs font-semibold md:col-span-2">SQL (optional, re-validated on every run)<textarea rows={3} maxLength={10000} value={sqlText} onChange={e => setSqlText(e.target.value)} className="mt-1.5 w-full rounded-lg border border-border bg-background p-3 font-mono text-xs outline-none focus:border-primary" /></label>
            <div className="flex justify-end gap-2 md:col-span-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Saving…' : 'Save query'}</Button>
            </div>
          </form>
        </section>
      )}

      {vizTarget && (
        <section className="panel p-5">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-sm font-semibold">Save visualization for “{vizTarget.title}”</h2>
            <button type="button" className="icon-button" aria-label="Close visualization form" onClick={() => setVizTarget(null)}><X size={15} /></button>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-48 text-xs font-semibold">Chart title<input maxLength={120} value={vizTitle} onChange={e => setVizTitle(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" /></label>
            <label className="w-40 text-xs font-semibold">Chart type<select value={vizType} onChange={e => setVizType(e.target.value as SavedChartType)} className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary">{CHART_TYPES.map(t => <option key={t} value={t}>{t}</option>)}</select></label>
            <Button disabled={!vizTitle.trim() || saveVizMutation.isPending} onClick={() => saveVizMutation.mutate()}>{saveVizMutation.isPending ? 'Saving…' : 'Save chart'}</Button>
          </div>
        </section>
      )}

      {queries.isPending ? (
        <div className="space-y-3">{[0, 1].map(i => <div key={i} className="skeleton h-36" />)}</div>
      ) : queries.isError ? (
        <div className="panel p-10 text-center text-sm text-muted-foreground">Unable to load saved queries.</div>
      ) : !(queries.data || []).length ? (
        <div className="panel p-12 text-center">
          <Bookmark className="mx-auto text-muted-foreground" size={24} />
          <p className="mt-3 text-sm font-semibold">No saved queries yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Save a query from the AI Workspace, Query History, or click New saved query.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {(queries.data || []).map(item => {
            const exec = execResults[item.id]
            return (
              <article key={item.id} className="panel space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold">{item.title}</h2>
                      <Badge>{item.connection_id === 'demo' ? 'Chinook Demo' : 'PostgreSQL'}</Badge>
                    </div>
                    {item.description && <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>}
                    <p className="mt-2 text-sm">{item.question}</p>
                    {item.sql_text && <pre className="mt-2 overflow-x-auto rounded-lg border border-border bg-background/50 p-3 text-xs text-muted-foreground scrollbar-thin"><code>{item.sql_text}</code></pre>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" disabled={!item.sql_text || (runMutation.isPending && runMutation.variables === item.id)} onClick={() => runMutation.mutate(item.id)}>
                      {runMutation.isPending && runMutation.variables === item.id ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run
                    </Button>
                    <Button size="sm" variant="outline" disabled={!item.sql_text} onClick={() => { setVizTarget(item); setVizTitle(item.title); setVizType('bar') }}>
                      <BarChart3 size={13} /> Save chart
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openEdit(item)}><Edit3 size={13} /> Edit</Button>
                    {confirmDelete === item.id ? (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                        <Button size="sm" className="bg-rose-600 text-white hover:bg-rose-500" onClick={() => deleteMutation.mutate(item.id)}>Confirm</Button>
                      </>
                    ) : (
                      <button type="button" className="icon-button" aria-label={`Delete ${item.title}`} onClick={() => setConfirmDelete(item.id)}><Trash2 size={14} /></button>
                    )}
                  </div>
                </div>
                {exec && (
                  <div className="overflow-hidden rounded-xl border border-border">
                    {exec.status === 'completed' && exec.result ? (
                      exec.result.columns.length >= 2 || exec.result.rows.length === 1
                        ? <ResultChart kind={exec.result.rows.length === 1 && exec.result.columns.length === 1 ? 'kpi' : 'table'} result={exec.result} />
                        : <ResultsTable result={exec.result} />
                    ) : (
                      <p className="p-4 text-xs text-rose-300">{exec.error_message || exec.status}</p>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
