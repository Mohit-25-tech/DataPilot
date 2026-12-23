'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookmarkPlus, Clock3, Eye, RotateCcw, Search, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { PageHeader } from '@/components/shared/page-header'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from '@/components/ui/sonner'
import type { QueryHistoryItem } from '@/lib/types'
import { formatNumber } from '@/lib/utils'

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

const ALL_VALUE = '__all__'

function formatTimestamp(iso: string) {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function QueryHistory() {
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [connectionId, setConnectionId] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [offset, setOffset] = useState(0)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
  const [selected, setSelected] = useState<QueryHistoryItem | null>(null)
  const limit = 15

  const connections = useQuery({ queryKey: ['connections'], queryFn: ({ signal }) => api.connections(signal) })
  const history = useQuery({
    queryKey: ['workspace-history', { search, status, connectionId, dateFrom, offset }],
    queryFn: ({ signal }) =>
      api.history(
        {
          limit,
          offset,
          ...(search.trim() ? { q: search.trim() } : {}),
          ...(status ? { status } : {}),
          ...(connectionId ? { connection_id: connectionId } : {}),
          ...(dateFrom ? { date_from: `${dateFrom}T00:00:00Z` } : {}),
        },
        signal,
      ),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteHistoryItem(id),
    onSuccess: async (_data, id) => {
      if (selected?.id === id) setSelected(null)
      setNotice({ kind: 'ok', text: 'History entry removed.' })
      toast.success('History entry removed')
      await queryClient.invalidateQueries({ queryKey: ['workspace-history'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not delete entry.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const clearMutation = useMutation({
    mutationFn: () => api.clearHistory(),
    onSuccess: async () => {
      setClearDialogOpen(false)
      setSelected(null)
      setOffset(0)
      setNotice({ kind: 'ok', text: 'Query history cleared.' })
      toast.success('Query history cleared')
      await queryClient.invalidateQueries({ queryKey: ['workspace-history'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not clear history.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const saveMutation = useMutation({
    mutationFn: (item: QueryHistoryItem) =>
      api.createSavedQuery({
        title: item.question.slice(0, 80),
        question: item.question,
        // Never persist failed or unvalidated SQL as executable saved SQL.
        sql_text: item.status === 'completed' ? item.sql_text : null,
        connection_id: item.connection_id || 'demo',
      }),
    onSuccess: async () => {
      setNotice({ kind: 'ok', text: 'Saved to your Saved Queries library.' })
      toast.success('Saved to Saved Queries library')
      await queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => {
      const text = err instanceof ApiError ? err.message : 'Could not save query.'
      setNotice({ kind: 'error', text })
      toast.error(text)
    },
  })

  const items = history.data?.items || []
  const total = history.data?.total || 0
  const hasFilters = Boolean(search.trim() || status || connectionId || dateFrom)

  function resetFilters() {
    setSearch('')
    setStatus('')
    setConnectionId('')
    setDateFrom('')
    setOffset(0)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Query History"
        description="Private execution log of your analytical queries. Only safe metadata is stored."
        badge={history.data ? <Badge>{formatNumber(total)} {total === 1 ? 'entry' : 'entries'}</Badge> : undefined}
        actions={
          total > 0 ? (
            <Button variant="outline" size="sm" onClick={() => setClearDialogOpen(true)}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear history
            </Button>
          ) : undefined
        }
      />

      {/* Search & filter toolbar */}
      <section aria-label="History filters" className="grid gap-2.5 rounded-lg border border-border bg-card p-3 md:grid-cols-[minmax(0,1.6fr)_180px_170px_156px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <label htmlFor="history-search" className="sr-only">Search history</label>
          <Input
            id="history-search"
            value={search}
            onChange={event => {
              setSearch(event.target.value)
              setOffset(0)
            }}
            placeholder="Search questions or SQL…"
            className="h-8 pl-8 text-xs"
          />
        </div>

        <Select
          value={connectionId || ALL_VALUE}
          onValueChange={value => {
            setConnectionId(value === ALL_VALUE ? '' : value)
            setOffset(0)
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter by connection">
            <SelectValue placeholder="All connections" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_VALUE}>All connections</SelectItem>
            {(connections.data || []).map(conn => (
              <SelectItem key={conn.id} value={conn.id}>
                {conn.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={status || ALL_VALUE}
          onValueChange={value => {
            setStatus(value === ALL_VALUE ? '' : value)
            setOffset(0)
          }}
        >
          <SelectTrigger size="sm" aria-label="Filter by status">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_VALUE}>All statuses</SelectItem>
            {STATUS_OPTIONS.map(opt => (
              <SelectItem key={opt} value={opt} className="capitalize">
                {opt.replaceAll('_', ' ')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          aria-label="From date"
          type="date"
          value={dateFrom}
          onChange={event => {
            setDateFrom(event.target.value)
            setOffset(0)
          }}
          className="h-8 text-xs"
        />

        {hasFilters && (
          <Button size="sm" variant="ghost" onClick={resetFilters} className="h-8 px-2.5">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Button>
        )}
      </section>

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

      {/* History table */}
      <section className="overflow-hidden rounded-lg border border-border bg-card">
        {history.isPending ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : history.isError ? (
          <div className="p-4">
            <ErrorBanner
              title="Query history unavailable"
              message="Confirm the backend and Phase 12 migration are ready."
              onRetry={() => void history.refetch()}
            />
          </div>
        ) : !items.length ? (
          <div className="p-4">
            <EmptyState
              icon={Clock3}
              title={hasFilters ? 'No matching history entries' : 'No history entries yet'}
              description={
                hasFilters
                  ? 'Try adjusting or resetting your search and filter criteria.'
                  : 'Ask a question in the AI Workspace to build your private query history.'
              }
              className="border-0 bg-transparent py-10"
              action={
                hasFilters ? (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    Reset filters
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[260px]">Question</TableHead>
                  <TableHead>Connection</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead>Executed</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map(item => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-[380px]">
                      <button
                        type="button"
                        onClick={() => setSelected(item)}
                        className="block max-w-full truncate text-left text-xs font-medium text-foreground hover:text-primary hover:underline"
                        title={item.question}
                      >
                        {item.question}
                      </button>
                      {item.error_category && (
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-destructive">
                          {item.error_category}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {item.connection_name || item.connection_id}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={item.status} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-xs text-muted-foreground">
                      {formatNumber(item.duration_ms)} ms
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-xs text-muted-foreground">
                      {item.row_count == null ? '—' : formatNumber(item.row_count)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatTimestamp(item.created_at)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          aria-label={`View details for ${item.question}`}
                          onClick={() => setSelected(item)}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          disabled={saveMutation.isPending}
                          onClick={() => saveMutation.mutate(item)}
                        >
                          <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                          Save
                        </Button>
                        <button
                          type="button"
                          className="icon-button !h-7 !w-7"
                          aria-label={`Delete history item ${item.id}`}
                          onClick={() => deleteMutation.mutate(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
              <span className="tabular-nums">
                Showing {offset + 1}–{Math.min(offset + items.length, total)} of {formatNumber(total)}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset === 0}
                  onClick={() => setOffset(o => Math.max(0, o - limit))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={offset + limit >= total}
                  onClick={() => setOffset(o => o + limit)}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* History detail Sheet */}
      <Sheet open={Boolean(selected)} onOpenChange={open => !open && setSelected(null)}>
        <SheetContent side="right" className="w-[460px] overflow-y-auto scrollbar-thin">
          {selected && (
            <>
              <SheetHeader>
                <div className="flex items-center gap-2">
                  <StatusBadge status={selected.status} />
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formatTimestamp(selected.created_at)}
                  </span>
                </div>
                <SheetTitle className="pt-1 leading-snug">{selected.question}</SheetTitle>
                <SheetDescription>{selected.connection_name || selected.connection_id}</SheetDescription>
              </SheetHeader>

              <dl className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card text-xs">
                <div className="flex items-center justify-between px-3 py-2">
                  <dt className="text-muted-foreground">Latency</dt>
                  <dd className="font-mono font-medium tabular-nums">{formatNumber(selected.duration_ms)} ms</dd>
                </div>
                <div className="flex items-center justify-between px-3 py-2">
                  <dt className="text-muted-foreground">Rows returned</dt>
                  <dd className="font-mono font-medium tabular-nums">
                    {selected.row_count == null ? '—' : formatNumber(selected.row_count)}
                  </dd>
                </div>
                <div className="flex items-center justify-between px-3 py-2">
                  <dt className="text-muted-foreground">Connection</dt>
                  <dd className="font-medium">{selected.connection_name || selected.connection_id}</dd>
                </div>
              </dl>

              {selected.error_category && (
                <div role="alert" className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  Error category: <span className="font-mono font-semibold">{selected.error_category}</span>
                </div>
              )}

              {selected.sql_text ? (
                <div className="space-y-1.5">
                  <SqlCodeBlock
                    sql={selected.sql_text}
                    label={selected.status === 'completed' ? 'Executed SQL' : 'Recorded SQL (not saved as executable)'}
                    validated={selected.status === 'completed'}
                  />
                  {selected.status !== 'completed' && (
                    <p className="text-[11px] text-muted-foreground">
                      Saving this entry stores the question only and omits unvalidated SQL.
                    </p>
                  )}
                </div>
              ) : (
                <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
                  No SQL was recorded for this run.
                </p>
              )}

              <div className="mt-auto flex items-center gap-2 border-t border-border pt-4">
                <Button size="sm" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate(selected)}>
                  <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Save to library
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="ml-auto"
                  disabled={deleteMutation.isPending}
                  onClick={() => deleteMutation.mutate(selected.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={clearDialogOpen}
        onOpenChange={setClearDialogOpen}
        title="Clear all query history?"
        description="This permanently removes every entry from your private query history. Saved queries and dashboards are not affected."
        confirmLabel="Confirm clear all"
        busy={clearMutation.isPending}
        onConfirm={() => clearMutation.mutate()}
      />
    </div>
  )
}
