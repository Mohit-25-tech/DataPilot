'use client'

import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookmarkPlus,
  Clock3,
  Database,
  LayoutGrid,
  PlugZap,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { retryTransientAuth, transientAuthRetryDelay } from '@/lib/query-retry'
import { useActiveConnection, useHistory } from '@/components/providers'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { KpiStrip, type KpiItem } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/components/ui/sonner'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { suggestionsForTables } from '@/lib/suggestions'
import type { QueryHistoryItem } from '@/lib/types'
import { formatNumber } from '@/lib/utils'

function formatRelativeTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export function Overview() {
  const queryClient = useQueryClient()
  const { activeConnectionId } = useActiveConnection()
  const { history: sessionHistory } = useHistory()

  const database = useQuery({
    queryKey: ['database-health', activeConnectionId],
    queryFn: ({ signal }) => api.databaseHealth(signal, activeConnectionId),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })
  const tables = useQuery({
    queryKey: ['tables', activeConnectionId],
    queryFn: ({ signal }) => api.tables(signal, activeConnectionId),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })
  const recent = useQuery({
    queryKey: ['workspace-history', { limit: 5 }],
    queryFn: ({ signal }) => api.history({ limit: 5 }, signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })
  const savedQueries = useQuery({
    queryKey: ['saved-queries'],
    queryFn: ({ signal }) => api.savedQueries(signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })
  const dashboards = useQuery({
    queryKey: ['dashboards'],
    queryFn: ({ signal }) => api.dashboards(signal),
    retry: retryTransientAuth,
    retryDelay: transientAuthRetryDelay,
  })

  const saveMutation = useMutation({
    mutationFn: (item: QueryHistoryItem) =>
      api.createSavedQuery({
        title: item.question.slice(0, 80),
        question: item.question,
        sql_text: item.status === 'completed' ? item.sql_text : null,
        connection_id: item.connection_id,
      }),
    onSuccess: () => {
      toast.success('Saved to your Saved Queries library')
      void queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => {
      toast.error(err instanceof ApiError ? err.message : 'Could not save query')
    },
  })

  const connected = database.data?.available === true
  const tableList = tables.data?.tables || []
  const hasAnyRowCount = tableList.some(table => table.row_count != null)
  const suggestions = suggestionsForTables(tableList.map(item => item.name))
  const persistentItems = recent.data?.items || []
  const activeDbLabel =
    tables.data?.database.database_name ||
    database.data?.database_type ||
    (activeConnectionId === 'demo' ? 'Chinook Demo' : 'Selected connection')

  const dbChecking = database.isPending || (database.isFetching && !database.data)
  const tablesChecking = tables.isPending || (tables.isFetching && !tables.data)
  const recentChecking = recent.isPending || (recent.isFetching && !recent.data)
  const savedChecking = savedQueries.isPending || (savedQueries.isFetching && !savedQueries.data)
  const dashboardsChecking = dashboards.isPending || (dashboards.isFetching && !dashboards.data)

  const kpis: KpiItem[] = [
    {
      label: 'Active database',
      value: dbChecking ? 'Checking' : connected ? 'Connected' : 'Unavailable',
      detail: dbChecking
        ? 'Initializing session and checking connection…'
        : connected
          ? `${activeDbLabel}${database.data?.database_type ? ` · ${database.data.database_type}` : ''}`
          : 'Backend or source unreachable',
      icon: Database,
      tone: dbChecking ? 'default' : connected ? 'success' : 'danger',
    },
    {
      label: 'My queries',
      value: recentChecking ? '—' : recent.data ? formatNumber(recent.data.total) : 'Unavailable',
      detail: recentChecking
        ? 'Loading your private history…'
        : recent.data
          ? 'Saved in your private history'
          : 'History endpoint unavailable',
      icon: Clock3,
    },
    {
      label: 'Saved queries',
      value: savedChecking ? '—' : savedQueries.data ? formatNumber(savedQueries.data.length) : 'Unavailable',
      detail: savedChecking ? 'Loading saved queries…' : 'Reusable validated queries',
      icon: Bookmark,
    },
    {
      label: 'Dashboards',
      value: dashboardsChecking ? '—' : dashboards.data ? formatNumber(dashboards.data.length) : 'Unavailable',
      detail: dashboardsChecking ? 'Loading dashboards…' : 'Personal chart collections',
      icon: LayoutGrid,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overview"
        description={`Active analytics source: ${activeDbLabel}`}
        badge={
          <StatusBadge
            status={dbChecking ? 'pending' : connected ? 'connected' : 'unavailable'}
            label={dbChecking ? 'Checking source' : connected ? 'Connected' : 'Unavailable'}
          />
        }
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/app/connections">
                <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
                Connections
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/app/workspace">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Ask your data
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </>
        }
      />

      <KpiStrip items={kpis} />

      <div className="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
        {/* Approved datasets compact table */}
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-foreground">Approved datasets</h2>
              <p className="text-xs text-muted-foreground">
                {tables.data
                  ? `${formatNumber(tableList.length)} policy-visible table${tableList.length === 1 ? '' : 's'}`
                  : 'Tables exposed by server allowlist policy'}
              </p>
            </div>
            <Link
              href="/app/explorer"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Explorer
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {tablesChecking ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-8 w-full" />)}
            </div>
          ) : tables.isError ? (
            <div className="p-4">
              <ErrorBanner
                title="Schema unavailable"
                message="Could not load approved tables for the active connection."
                onRetry={() => void tables.refetch()}
              />
            </div>
          ) : tableList.length ? (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Table</TableHead>
                    <TableHead className="text-right">Columns</TableHead>
                    {hasAnyRowCount && <TableHead className="text-right">Rows</TableHead>}
                    <TableHead className="text-right">Schema</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tableList.slice(0, 8).map(table => (
                    <TableRow key={table.name}>
                      <TableCell className="font-mono text-xs font-medium text-foreground">{table.name}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                        {formatNumber(table.column_count)}
                      </TableCell>
                      {hasAnyRowCount && (
                        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                          {table.row_count == null ? '—' : formatNumber(table.row_count)}
                        </TableCell>
                      )}
                      <TableCell className="text-right">
                        <Link
                          href={`/app/explorer?table=${encodeURIComponent(table.name)}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Inspect
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {tableList.length > 8 && (
                <div className="border-t border-border px-4 py-2 text-right text-xs text-muted-foreground">
                  Showing 8 of {tableList.length} tables ·{' '}
                  <Link href="/app/explorer" className="font-medium text-primary hover:underline">
                    View all
                  </Link>
                </div>
              )}
            </>
          ) : (
            <div className="p-4">
              <EmptyState
                icon={Database}
                title="No approved tables"
                description="The current connection policy does not expose any tables for querying."
              />
            </div>
          )}
        </section>

        {/* Schema-aware quick analysis */}
        <section className="flex flex-col rounded-lg border border-border bg-card">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">Quick analysis</h2>
            <p className="text-xs text-muted-foreground">Starter questions matched to {activeDbLabel}</p>
          </div>
          {tablesChecking ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-9 w-full" />)}
            </div>
          ) : suggestions.length ? (
            <div className="divide-y divide-border">
              {suggestions.map(prompt => (
                <Link
                  key={prompt}
                  href={`/app/workspace?q=${encodeURIComponent(prompt)}`}
                  className="group flex items-center justify-between gap-3 px-4 py-3 text-xs leading-snug text-foreground transition-colors hover:bg-surface-2/60"
                >
                  <span>{prompt}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />
                </Link>
              ))}
            </div>
          ) : (
            <div className="p-6 text-center text-xs text-muted-foreground">
              Connect an analytics database with approved tables to see tailored starter questions.
            </div>
          )}
        </section>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
        {/* Recent activity (explicitly distinguishes persistent vs session-only) */}
        <section className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground">Recent activity</h2>
              <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {recent.isError ? 'Session only' : 'Persistent history'}
              </span>
            </div>
            <Link
              href="/app/history"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              View history
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {recentChecking ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2].map(i => <Skeleton key={i} className="h-11 w-full" />)}
            </div>
          ) : recent.isError ? (
            <div className="space-y-3 p-4">
              <p className="text-xs text-muted-foreground">
                Persistent query history is unavailable right now. Showing activity from this browser session only.
              </p>
              {sessionHistory.length ? (
                <div className="divide-y divide-border overflow-hidden rounded-md border border-border">
                  {sessionHistory.slice(0, 5).map(item => (
                    <div key={item.request_id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <Link href={`/app/inspector?req=${encodeURIComponent(item.request_id)}`} className="min-w-0 flex-1 hover:underline">
                        <p className="truncate text-xs font-medium text-foreground">{item.question}</p>
                        <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {formatNumber(item.metrics.total_latency_ms)} ms
                          {item.result ? ` · ${formatNumber(item.result.returned_row_count)} rows` : ''}
                        </p>
                      </Link>
                      <StatusBadge status={item.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={Clock3}
                  title="No session activity yet"
                  description="Questions asked in this browser session will appear here until persistent history is reachable."
                  className="border-0 bg-transparent py-8"
                />
              )}
            </div>
          ) : persistentItems.length ? (
            <div className="divide-y divide-border">
              {persistentItems.map(item => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-surface-2/40"
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      href="/app/history"
                      className="block truncate text-xs font-medium text-foreground hover:text-primary hover:underline"
                      title={item.question}
                    >
                      {item.question}
                    </Link>
                    <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {item.connection_name || item.connection_id}
                      {' · '}
                      {formatNumber(item.duration_ms)} ms
                      {item.row_count != null ? ` · ${formatNumber(item.row_count)} row${item.row_count === 1 ? '' : 's'}` : ''}
                      {item.created_at ? ` · ${formatRelativeTime(item.created_at)}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <StatusBadge status={item.status} />
                    <Link
                      href={`/app/workspace?q=${encodeURIComponent(item.question)}`}
                      className="icon-button !h-7 !w-7"
                      aria-label={`Rerun query: ${item.question}`}
                      title="Rerun in AI Workspace"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      className="icon-button !h-7 !w-7"
                      aria-label={`Save query: ${item.question}`}
                      title="Save query"
                      disabled={saveMutation.isPending}
                      onClick={() => saveMutation.mutate(item)}
                    >
                      <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4">
              <EmptyState
                icon={Clock3}
                title="No queries yet"
                description="Ask a question in the AI Workspace to populate your private query history."
                className="border-0 bg-transparent py-8"
                action={
                  <Button size="sm" asChild>
                    <Link href="/app/workspace">Open AI Workspace</Link>
                  </Button>
                }
              />
            </div>
          )}
        </section>

        {/* Compact system status (infrastructure metrics stay in Observability) */}
        <section className="flex flex-col rounded-lg border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">System status</h2>
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <dl className="divide-y divide-border text-xs">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">Analytics database</dt>
              <dd>
                <StatusBadge
                  status={dbChecking ? 'pending' : connected ? 'connected' : 'unavailable'}
                  label={dbChecking ? 'Checking' : connected ? 'Connected' : 'Unavailable'}
                />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">SQL policy enforcement</dt>
              <dd className="font-medium text-foreground">Server-side AST</dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">Execution mode</dt>
              <dd className="font-medium text-foreground">Read-only</dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">AI provider readiness</dt>
              <dd><StatusBadge status="unknown" label="Checked on ask" showIcon={false} /></dd>
            </div>
          </dl>
          <div className="mt-auto border-t border-border bg-surface-2/40 px-4 py-2.5 text-right">
            <Link
              href="/app/observability"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Operational metrics in Observability
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}
