'use client'

import { useQuery } from '@tanstack/react-query'
import { Award, Clock3, FlaskConical, ShieldCheck, Sparkles, Wrench } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartTooltip } from '@/components/shared/chart-tooltip'
import { EmptyState } from '@/components/shared/empty-state'
import { KpiStrip } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { CHART_GRID_STROKE, CHART_SERIES_VARS, CHART_TICK_STYLE } from '@/lib/chart-theme'
import { formatNumber } from '@/lib/utils'

function percent(value: number | string | null | undefined) {
  return typeof value === 'number' ? `${formatNumber(value * 100, 1)}%` : 'Unavailable'
}

export function Evaluation() {
  const report = useQuery({ queryKey: ['evaluation'], queryFn: ({ signal }) => api.evaluation(signal) })
  const data = report.data
  const overall = data?.overall
  const categories = Object.entries(data?.categories || {}).map(([name, item]) => ({
    name: name.replaceAll('_', ' '),
    accuracy: typeof item.result_correctness === 'number' ? Number((item.result_correctness * 100).toFixed(1)) : null,
    cases: item.cases,
  }))
  const scoredCategories = categories.filter((item): item is { name: string; accuracy: number; cases: number | string | null } => item.accuracy !== null)
  const providers = Object.entries(data?.providers || {})

  return (
    <div className="space-y-5">
      <PageHeader
        title="Evaluation Lab"
        description="Benchmark accuracy, SQL security rejection rates, repair success, and latency from configured Phase 8 reports."
        badge={
          data && (
            <StatusBadge
              status={data.measurement === 'mocked' ? 'mocked' : 'live'}
              label={data.measurement === 'mocked' ? 'Mocked workflow results' : 'Live provider results'}
            />
          )
        }
      />

      {report.isPending ? (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map(i => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
          <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <Skeleton className="h-80 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        </div>
      ) : report.isError ? (
        <EmptyState
          icon={FlaskConical}
          title="No benchmark report configured"
          description="Run the Phase 8 benchmark and set EVALUATION_REPORT_PATH for the Next.js server. DataPilot will render its actual metrics here."
        />
      ) : (
        <>
          <KpiStrip
            items={[
              {
                label: 'Result correctness',
                value: percent(overall?.result_correctness),
                detail: 'Semantic result comparison',
                icon: Award,
              },
              {
                label: 'Security accuracy',
                value: percent(overall?.security_rejection_accuracy),
                detail: 'Rejected before execution',
                icon: ShieldCheck,
              },
              {
                label: 'SQL repair success',
                value: percent(overall?.sql_repair_success_rate),
                detail: 'Correct after repair',
                icon: Wrench,
              },
              {
                label: 'P95 latency',
                value: typeof overall?.p95_latency_ms === 'number' ? `${formatNumber(overall.p95_latency_ms)} ms` : 'Unavailable',
                detail: 'End-to-end agent run',
                icon: Clock3,
              },
            ]}
          />

          <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <section className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="border-b border-border bg-surface-2 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">Accuracy by category</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Categories without result rows remain unscored.
                </p>
              </div>
              <div className="p-4">
                {scoredCategories.length ? (
                  <div className="h-[310px] w-full" role="img" aria-label="Accuracy by evaluation category">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={scoredCategories} layout="vertical" margin={{ top: 4, right: 20, bottom: 4, left: 20 }}>
                        <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" horizontal={false} />
                        <XAxis
                          type="number"
                          domain={[0, 100]}
                          tick={CHART_TICK_STYLE}
                          axisLine={{ stroke: CHART_GRID_STROKE }}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={108}
                          tick={CHART_TICK_STYLE}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: 'var(--surface-2)' }}
                          content={<ChartTooltip valueFormatter={value => `${value}%`} />}
                        />
                        <Bar dataKey="accuracy" name="Accuracy" fill={CHART_SERIES_VARS[0]} radius={[0, 4, 4, 0]} maxBarSize={28} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="flex h-[310px] items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                    No category accuracy scores are available in this report.
                  </div>
                )}
              </div>
            </section>

            <section className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
              <div className="border-b border-border bg-surface-2 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">Benchmark context</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Report scope and resource totals.
                </p>
              </div>
              <dl className="divide-y divide-border px-4">
                {[
                  { label: 'Cases evaluated', value: typeof overall?.cases === 'number' ? formatNumber(overall.cases) : overall?.cases },
                  { label: 'Dataset version', value: data?.dataset_version },
                  { label: 'Execution mode', value: data?.mode },
                  { label: 'Input tokens', value: typeof overall?.input_tokens === 'number' ? formatNumber(overall.input_tokens) : overall?.input_tokens },
                  { label: 'Output tokens', value: typeof overall?.output_tokens === 'number' ? formatNumber(overall.output_tokens) : overall?.output_tokens },
                  {
                    label: 'Estimated cost',
                    value: overall?.estimated_cost_usd == null ? null : `$${overall.estimated_cost_usd}`,
                  },
                ].map(row => (
                  <div key={row.label} className="flex items-center justify-between gap-4 py-3 text-xs">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="font-mono font-medium text-foreground tabular-nums">{row.value ?? 'Unavailable'}</dd>
                  </div>
                ))}
              </dl>
              <div
                className={`mt-auto border-t px-4 py-3 text-[11px] leading-relaxed text-muted-foreground ${
                  data?.measurement === 'mocked'
                    ? 'border-warning/30 bg-warning/10'
                    : 'border-border bg-surface-2/50'
                }`}
              >
                {data?.measurement === 'mocked'
                  ? 'These scores validate the workflow with deterministic model fixtures. They do not measure live provider accuracy.'
                  : 'These scores reflect the configured live benchmark and its report scope.'}
              </div>
            </section>
          </div>

          <section className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-4 py-3">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-foreground">Provider comparison</h2>
            </div>
            {data?.measurement === 'live' && providers.length > 1 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Provider</TableHead>
                    <TableHead className="text-right">Cases</TableHead>
                    <TableHead className="text-right">Result accuracy</TableHead>
                    <TableHead className="text-right">Avg latency</TableHead>
                    <TableHead className="text-right">Fallbacks</TableHead>
                    <TableHead className="text-right">Cost / success</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {providers.map(([name, item]) => (
                    <TableRow key={name}>
                      <TableCell className="font-medium capitalize text-foreground">{name}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{item.cases ?? '—'}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{percent(item.result_correctness)}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {typeof item.average_latency_ms === 'number'
                          ? `${formatNumber(item.average_latency_ms)} ms`
                          : 'Unavailable'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{item.fallback_count ?? '—'}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {item.estimated_cost_per_success_usd == null
                          ? 'Unavailable'
                          : `$${item.estimated_cost_per_success_usd}`}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="px-4 py-5 text-xs leading-relaxed text-muted-foreground">
                Comparable live isolated-provider reports are not available. Mocked runs are never presented as provider performance.
              </p>
            )}
          </section>

          <section className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="border-b border-border bg-surface-2 px-4 py-3">
              <h2 className="text-sm font-semibold text-foreground">Historical comparison</h2>
            </div>
            <p className="px-4 py-5 text-xs text-muted-foreground">
              No matching previous report is configured for this dashboard.
            </p>
          </section>
        </>
      )}
    </div>
  )
}
