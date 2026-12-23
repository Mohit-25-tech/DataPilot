'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Clock3,
  Database,
  Layers3,
  PlugZap,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { api } from '@/lib/api'
import { useActiveConnection, useHistory } from '@/components/providers'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { KpiStrip, type KpiItem } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { suggestionsForTables } from '@/lib/suggestions'
import { formatNumber } from '@/lib/utils'

export function Overview() {
  const { activeConnectionId } = useActiveConnection()
  const { history: sessionHistory } = useHistory()
  const database = useQuery({
    queryKey: ['database-health', activeConnectionId],
    queryFn: ({ signal }) => api.databaseHealth(signal, activeConnectionId),
  })
  const tables = useQuery({
    queryKey: ['tables', activeConnectionId],
    queryFn: ({ signal }) => api.tables(signal, activeConnectionId),
  })
  const metrics = useQuery({
    queryKey: ['metrics'],
    queryFn: ({ signal }) => api.metrics(signal),
  })
  const recent = useQuery({
    queryKey: ['workspace-history', { limit: 5 }],
    queryFn: ({ signal }) => api.history({ limit: 5 }, signal),
    retry: false,
  })

  const connected = database.data?.available === true
  const tableList = tables.data?.tables || []
  const suggestions = suggestionsForTables(tables.data?.tables.map(item => item.name))
  const persistentItems = recent.data?.items || []
  const activeDbLabel = tables.data?.database.database_name || database.data?.database_type || (activeConnectionId === 'demo' ? 'Chinook Demo' : 'Selected connection')

  const kpis: KpiItem[] = [
    {
      label: 'Database status',
      value: database.isPending ? 'Checking' : connected ? 'Connected' : 'Unavailable',
      detail: connected ? (database.data?.database_type || 'Read-only') : 'Backend or source unreachable',
      icon: Database,
      tone: database.isPending ? 'default' : connected ? 'success' : 'danger',
    },
    {
      label: 'Approved datasets',
      value: tables.isPending ? '—' : tables.data ? formatNumber(tableList.length) : 'Unavailable',
      detail: 'Policy-visible tables',
      icon: Layers3,
    },
    {
      label: 'API requests',
      value: metrics.data ? formatNumber(metrics.data.apiRequests) : 'Unavailable',
      detail: 'Current backend process',
      tooltip: 'In-memory counter reset whenever the FastAPI server restarts.',
      icon: Activity,
    },
    {
      label: 'Avg. API latency',
      value: metrics.data?.averageLatencyMs == null ? 'Unavailable' : `${formatNumber(metrics.data.averageLatencyMs)} ms`,
      detail: 'Current backend process',
      tooltip: 'Mean HTTP request duration across API calls since process startup.',
      icon: Clock3,
    },
  ]

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overview"
        description={`Active analytics source: ${activeDbLabel}`}
        badge={
          <StatusBadge
            status={database.isPending ? 'pending' : connected ? 'connected' : 'unavailable'}
            label={database.isPending ? 'Checking source' : connected ? 'Connected' : 'Unavailable'}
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
              <p className="text-xs text-muted-foreground">Tables exposed by server allowlist policy</p>
            </div>
            <Link
              href="/app/explorer"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Explorer
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          {tables.isPending ? (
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
                    <TableHead className="text-right">Rows</TableHead>
                    <TableHead className="text-right">Schema</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tableList.slice(0, 8).map(table => (
                    <TableRow key={table.name}>
                      <TableCell className="font-mono text-xs font-medium text-foreground">{table.name}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">{formatNumber(table.column_count)}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {table.row_count == null ? '—' : formatNumber(table.row_count)}
                      </TableCell>
                      <TableCell className="text-right">
                        <Link
                          href="/app/explorer"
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
            <p className="text-xs text-muted-foreground">Starter questions matched to the active schema</p>
          </div>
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

          {recent.isPending ? (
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
                    <Link
                      key={item.request_id}
                      href="/app/inspector"
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-surface-2/60"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-foreground">{item.question}</p>
                        <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {formatNumber(item.metrics.total_latency_ms)} ms
                        </p>
                      </div>
                      <StatusBadge status={item.status} />
                    </Link>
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
                <Link
                  key={item.id}
                  href="/app/history"
                  className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-surface-2/60"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">{item.question}</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {item.connection_name || item.connection_id} · {formatNumber(item.duration_ms)} ms
                      {item.row_count != null ? ` · ${formatNumber(item.row_count)} rows` : ''}
                    </p>
                  </div>
                  <StatusBadge status={item.status} />
                </Link>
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

        {/* System posture */}
        <section className="rounded-lg border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">System status</h2>
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <dl className="divide-y divide-border text-xs">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">Analytics database</dt>
              <dd>
                <StatusBadge
                  status={database.isPending ? 'pending' : connected ? 'connected' : 'unavailable'}
                  label={database.isPending ? 'Checking' : connected ? 'Connected' : 'Unavailable'}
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
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">Guardrail rejections</dt>
              <dd className="font-mono font-medium text-foreground tabular-nums">
                {metrics.data ? formatNumber(metrics.data.guardrailRejections) : 'Unavailable'}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  )
}
