'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookmarkPlus, Clock3, Search, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/utils'
import type { QueryHistoryItem } from '@/lib/types'

const STATUS_OPTIONS = [
  'completed',
  'rejected',
  'cannot_answer',
  'clarification_required',
  'unsupported',
  'failed',
  'timeout',
  'budget_exceeded',
]

export function QueryHistory() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [connectionId, setConnectionId] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [offset, setOffset] = useState(0)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const limit = 15

  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })
  const history = useQuery({
    queryKey: ['workspace-history', { search, status, connectionId, dateFrom, offset }],
    queryFn: ({ signal }) => api.history({
      limit,
      offset,
      ...(search.trim() ? { q: search.trim() } : {}),
      ...(status ? { status } : {}),
      ...(connectionId ? { connection_id: connectionId } : {}),
      ...(dateFrom ? { date_from: `${dateFrom}T00:00:00Z` } : {}),
    }, signal),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteHistoryItem(id),
    onSuccess: async () => {
      setNotice({ kind: 'ok', text: 'History entry removed.' })
      await queryClient.invalidateQueries({ queryKey: ['workspace-history'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not delete entry.' }),
  })

  const clearMutation = useMutation({
    mutationFn: () => api.clearHistory(),
    onSuccess: async () => {
      setConfirmClear(false)
      setOffset(0)
      setNotice({ kind: 'ok', text: 'Query history cleared.' })
      await queryClient.invalidateQueries({ queryKey: ['workspace-history'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not clear history.' }),
  })

  const saveMutation = useMutation({
    mutationFn: (item: QueryHistoryItem) => api.createSavedQuery({
      title: item.question.slice(0, 80),
      question: item.question,
      // Never persist failed or unvalidated SQL as executable saved SQL.
      sql_text: item.status === 'completed' ? item.sql_text : null,
      connection_id: item.connection_id || 'demo',
    }),
    onSuccess: async () => {
      setNotice({ kind: 'ok', text: 'Saved to your Saved Queries library.' })
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => setNotice({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not save query.' }),
  })

  const items = history.data?.items || []
  const total = history.data?.total || 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="eyebrow mb-3 flex items-center gap-2"><Clock3 size={12} /> PERSONAL WORKSPACE</div>
          <h1 className="page-title">Query history.</h1>
          <p className="page-subtitle">Search, filter, save, and clean up your past analytical queries. Only safe metadata is stored.</p>
        </div>
        {total > 0 && (
          confirmClear ? (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmClear(false)}>Cancel</Button>
              <Button size="sm" className="bg-rose-600 text-white hover:bg-rose-500" disabled={clearMutation.isPending} onClick={() => clearMutation.mutate()}>Confirm clear all</Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setConfirmClear(true)}><Trash2 size={14} /> Clear history</Button>
          )
        )}
      </div>

      <section className="panel grid gap-3 p-4 md:grid-cols-4">
        <label className="relative block md:col-span-2">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <span className="sr-only">Search history</span>
          <input value={search} onChange={e => { setSearch(e.target.value); setOffset(0) }} placeholder="Search questions or SQL..." className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-xs outline-none focus:border-primary" />
        </label>
        <label className="block">
          <span className="sr-only">Filter by connection</span>
          <select aria-label="Filter by connection" value={connectionId} onChange={e => { setConnectionId(e.target.value); setOffset(0) }} className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs outline-none focus:border-primary">
            <option value="">All connections</option>
            {(connections.data || []).map(conn => <option key={conn.id} value={conn.id}>{conn.name}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="Filter by status" value={status} onChange={e => { setStatus(e.target.value); setOffset(0) }} className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs outline-none focus:border-primary">
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map(opt => <option key={opt} value={opt}>{opt.replaceAll('_', ' ')}</option>)}
          </select>
          <input aria-label="From date" type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setOffset(0) }} className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs outline-none focus:border-primary" />
        </div>
      </section>

      {notice && (
        <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-4 py-2.5 text-xs ${notice.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'}`}>
          {notice.text}
        </p>
      )}

      <section className="panel overflow-hidden">
        {history.isPending ? (
          <div className="space-y-3 p-6">{[0, 1, 2].map(i => <div key={i} className="skeleton h-16" />)}</div>
        ) : history.isError ? (
          <div className="p-10 text-center text-sm text-muted-foreground">Query history is unavailable. Confirm the backend and Phase 12 migration are ready.</div>
        ) : !items.length ? (
          <div className="p-12 text-center">
            <Clock3 className="mx-auto text-muted-foreground" size={24} />
            <p className="mt-3 text-sm font-semibold">No history entries found</p>
            <p className="mt-1 text-xs text-muted-foreground">Ask a question in the AI Workspace to build your private history.</p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-border">
              {items.map(item => (
                <article key={item.id} className="flex flex-col gap-3 p-5 md:flex-row md:items-start md:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={item.status === 'completed' ? 'text-emerald-300' : item.status === 'rejected' ? 'text-rose-300' : 'text-amber-300'}>
                        {item.status.replaceAll('_', ' ')}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">{item.connection_name || item.connection_id}</span>
                      <span className="text-[11px] text-muted-foreground">· {formatNumber(item.duration_ms)} ms</span>
                      {item.row_count != null && <span className="text-[11px] text-muted-foreground">· {item.row_count} rows</span>}
                      <span className="text-[11px] text-muted-foreground">· {new Date(item.created_at).toLocaleString()}</span>
                    </div>
                    <h2 className="text-sm font-medium">{item.question}</h2>
                    {item.sql_text && <pre className="overflow-x-auto rounded-lg border border-border bg-background/50 px-3 py-2 text-[11px] text-muted-foreground scrollbar-thin"><code>{item.sql_text}</code></pre>}
                    {item.error_category && <p className="text-[11px] text-rose-300">Category: {item.error_category}</p>}
                  </div>
                  <div className="flex flex-none items-center gap-2">
                    <Button size="sm" variant="outline" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate(item)}>
                      <BookmarkPlus size={13} /> Save
                    </Button>
                    <button type="button" className="icon-button" aria-label={`Delete history item ${item.id}`} onClick={() => deleteMutation.mutate(item.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted-foreground">
              <span>Showing {offset + 1}–{Math.min(offset + items.length, total)} of {total}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(o => Math.max(0, o - limit))}>Previous</Button>
                <Button size="sm" variant="outline" disabled={offset + limit >= total} onClick={() => setOffset(o => o + limit)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
