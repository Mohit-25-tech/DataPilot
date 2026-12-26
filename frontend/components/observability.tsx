'use client'

import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowUpRight,
  Clock3,
  Coins,
  DatabaseZap,
  GitFork,
  RefreshCw,
  ShieldAlert,
  Waypoints,
} from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTooltip } from '@/components/shared/chart-tooltip'
import { ErrorBanner } from '@/components/shared/error-banner'
import { KpiStrip } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { CHART_GRID_STROKE, CHART_SERIES_VARS, CHART_TICK_STYLE } from '@/lib/chart-theme'
import { formatNumber } from '@/lib/utils'

function formatCounter(value: number | null | undefined): string {
  return value == null ? 'Unavailable' : formatNumber(value)
}

export function Observability({
  grafanaUrl = null,
  langfuseUrl = null,
}: {
  grafanaUrl?: string | null
  langfuseUrl?: string | null
} = {}) {
  const metrics = useQuery({
    queryKey: ['metrics'],
    queryFn: ({ signal }) => api.metrics(signal),
    refetchInterval: 30_000,
  })
  const data = metrics.data
  const grafana = grafanaUrl
  const langfuse = langfuseUrl

  return (
    <div className="space-y-5">
      <PageHeader
        title="Observability"
        description="Live backend counters, LLM provider attempt distribution, and security guardrail telemetry."
        badge={
          <Badge variant={metrics.isError ? 'danger' : 'outline'}>
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${metrics.isError ? 'bg-destructive' : data ? 'bg-success' : 'bg-muted-foreground'}`}
            />
            {data?.uptimeScope || (metrics.isPending ? 'Loading telemetry' : 'Metrics unavailable')}
          </Badge>
        }
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void metrics.refetch()}
            disabled={metrics.isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${metrics.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {metrics.isPending ? (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map(i => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <Skeleton className="h-72 w-full" />
            <Skeleton className="h-72 w-full" />
          </div>
        </div>
      ) : metrics.isError ? (
        <ErrorBanner
          title="Operational metrics unavailable"
          message="Start the FastAPI backend and ensure the Next.js server can reach its protected Prometheus metrics endpoint."
          onRetry={() => void metrics.refetch()}
        />
      ) : (
        <>
          <KpiStrip
            items={[
              {
                label: 'API requests',
                value: data ? formatNumber(data.apiRequests) : 'Unavailable',
                detail: 'Total HTTP requests',
                icon: Activity,
              },
              {
                label: 'Success rate',
                value: data?.apiSuccessRate == null ? 'Unavailable' : `${formatNumber(data.apiSuccessRate * 100, 1)}%`,
                detail: 'HTTP 2xx responses',
                icon: Waypoints,
                tone:
                  data?.apiSuccessRate == null
                    ? 'default'
                    : data.apiSuccessRate >= 0.98
                      ? 'success'
                      : data.apiSuccessRate >= 0.9
                        ? 'warning'
                        : 'danger',
              },
              {
                label: 'Average latency',
                value: data?.averageLatencyMs == null ? 'Unavailable' : `${formatNumber(data.averageLatencyMs)} ms`,
                detail: data?.p95LatencyMs != null ? `P95 ~${formatNumber(data.p95LatencyMs)} ms (histogram)` : 'Mean API request duration',
                icon: Clock3,
              },
              {
                label: 'Estimated API cost',
                value: data?.estimatedCostUsd == null ? 'Unavailable' : `$${formatNumber(data.estimatedCostUsd, 4)}`,
                detail: 'Configured model prices only',
                icon: Coins,
              },
            ]}
          />

          <KpiStrip
            items={[
              {
                label: 'MCP tool calls',
                value: formatCounter(data?.mcpCalls),
                detail: 'Total invocations',
                icon: DatabaseZap,
              },
              {
                label: 'MCP latency',
                value: data?.mcpAverageLatencyMs == null ? 'Unavailable' : `${formatNumber(data.mcpAverageLatencyMs)} ms`,
                detail: 'Mean tool duration',
                icon: Clock3,
              },
              {
                label: 'Guardrail rejections',
                value: formatCounter(data?.guardrailRejections),
                detail:
                  data?.guardrailRejections
                    ? `${formatNumber(data.sqlGuardrailRejections ?? data.guardrailRejections)} SQL · ${formatNumber(data.intentPolicyRejections ?? 0)} intent blocked`
                    : 'SQL & intent policy blocks',
                icon: ShieldAlert,
                tone: data?.guardrailRejections ? 'warning' : 'default',
              },
              {
                label: 'SQL timeouts',
                value: formatCounter(data?.sqlTimeouts),
                detail: 'Terminated by timeout',
                icon: GitFork,
                tone: data?.sqlTimeouts ? 'danger' : 'default',
              },
            ]}
          />

          {data?.cacheStats && (
            <KpiStrip
              items={[
                {
                  label: 'Plan cache hits',
                  value: formatNumber(data.cacheStats.planHits + data.cacheStats.planCoalesced),
                  detail: `${formatNumber(data.cacheStats.planMisses)} misses · SQL plans only`,
                  icon: Activity,
                  tone: data.cacheStats.planHits + data.cacheStats.planCoalesced > 0 ? 'success' : 'default',
                },
                {
                  label: 'Schema cache hits',
                  value: formatNumber(data.cacheStats.schemaHits),
                  detail: `${formatNumber(data.cacheStats.schemaMisses)} misses`,
                  icon: DatabaseZap,
                },
                {
                  label: 'LLM calls skipped',
                  value: formatNumber(data.cacheStats.llmCallsSkipped),
                  detail: 'Avoided via plan cache',
                  icon: Waypoints,
                  tone: data.cacheStats.llmCallsSkipped > 0 ? 'success' : 'default',
                },
                {
                  label: 'Stale plans evicted',
                  value: formatNumber(data.cacheStats.planStaleRejected),
                  detail: 'Rejected on revalidation',
                  icon: ShieldAlert,
                  tone: data.cacheStats.planStaleRejected > 0 ? 'warning' : 'default',
                },
              ]}
            />
          )}

          <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <section className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="border-b border-border bg-surface-2 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">LLM provider requests</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Attempt counts by provider · {data?.uptimeScope.toLowerCase()} (no synthetic time-series)
                </p>
              </div>
              <div className="p-4">
                {data?.providerRequests.length ? (
                  <div className="h-64 w-full" role="img" aria-label="Provider request counts">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.providerRequests} margin={{ top: 8, right: 12, bottom: 4, left: -8 }}>
                        <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="provider" tick={CHART_TICK_STYLE} axisLine={{ stroke: CHART_GRID_STROKE }} tickLine={false} />
                        <YAxis allowDecimals={false} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
                        <Tooltip
                          cursor={{ fill: 'var(--surface-2)' }}
                          content={<ChartTooltip valueFormatter={v => `${formatNumber(Number(v))} requests`} />}
                        />
                        <Bar dataKey="count" name="Requests" fill={CHART_SERIES_VARS[0]} radius={[4, 4, 0, 0]} maxBarSize={56} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                    No LLM provider attempts recorded yet in this backend process.
                  </div>
                )}
              </div>
            </section>

            <section className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
              <div className="border-b border-border bg-surface-2 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">Model usage</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Reported token totals; missing values remain unavailable.
                </p>
              </div>
              <dl className="divide-y divide-border px-4">
                {[
                  { label: 'Input tokens', value: formatCounter(data?.inputTokens) },
                  { label: 'Output tokens', value: formatCounter(data?.outputTokens) },
                  { label: 'Provider fallbacks', value: formatCounter(data?.fallbacks) },
                  { label: 'Provider failures', value: formatCounter(data?.llmFailures) },
                ].map(row => (
                  <div key={row.label} className="flex items-center justify-between gap-4 py-3 text-xs">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="font-mono font-semibold text-foreground tabular-nums">{row.value}</dd>
                  </div>
                ))}
              </dl>
              {data?.agentOutcomes && Object.keys(data.agentOutcomes).length > 0 && (
                <div className="border-t border-border px-4 py-3">
                  <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Analytical outcomes (distinct from HTTP 2xx)
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                    {Object.entries(data.agentOutcomes).map(([status, count]) => (
                      <div key={status} className="flex items-center justify-between gap-2">
                        <dt className="truncate capitalize text-muted-foreground">{status.replaceAll('_', ' ')}</dt>
                        <dd className="font-mono font-medium text-foreground tabular-nums">{formatNumber(count)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              <div className="mt-auto border-t border-border bg-surface-2/50 px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
                Counters reflect the active backend process since startup. Unavailable model pricing is shown as Unavailable rather than $0.00.
              </div>
            </section>
          </div>
        </>
      )}

      <section className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-b border-border bg-surface-2 px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">Monitoring integrations</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            External URLs reflect configuration presence only; live availability is not probed from the browser.
          </p>
        </div>
        <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {[
            {
              label: 'Grafana dashboards',
              href: grafana,
              note: 'Prometheus system, API, and provider latency panels',
            },
            {
              label: 'Langfuse traces',
              href: langfuse,
              note: 'Request-level LLM trace and prompt telemetry',
            },
          ].map(link => (
            <div key={link.label} className="flex items-center justify-between gap-4 px-4 py-4">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-foreground">{link.label}</h3>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{link.note}</p>
              </div>
              {link.href ? (
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant="info">Configured</Badge>
                  <Button asChild size="icon" variant="outline" className="h-8 w-8">
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${link.label}`}
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </Button>
                </div>
              ) : (
                <Badge>Not configured</Badge>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
