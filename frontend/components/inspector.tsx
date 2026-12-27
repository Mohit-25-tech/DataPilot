'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clock3,
  Cpu,
  GitBranch,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react'
import { useHistory } from '@/components/providers'
import { EmptyState } from '@/components/shared/empty-state'
import { KpiStrip } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { StatusBadge } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn, formatNumber } from '@/lib/utils'

function stepDotClass(status: string): string {
  const s = status.toLowerCase()
  if (s === 'failed' || s === 'error' || s === 'rejected') return 'bg-destructive border-destructive/30'
  if (s === 'timeout' || s === 'warning') return 'bg-warning border-warning/30'
  if (s === 'skipped') return 'bg-muted-foreground/50 border-border'
  return 'bg-success border-success/30'
}

export function Inspector() {
  const { history } = useHistory()
  const [selected, setSelected] = useState<string | null>(null)
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const req = new URLSearchParams(window.location.search).get('req')
    if (!req) return
    const id = window.setTimeout(() => setSelected(req), 0)
    return () => window.clearTimeout(id)
  }, [])

  const response = history.find(item => item.request_id === selected) || history[0]
  const trace = response?.agent.trace || []
  const stageSteps = trace.filter(item => item.node !== 'llm_attempt')
  const llmTraceItems = trace.filter(item => item.node === 'llm_attempt')
  const taskToNode: Record<string, string> = {
    intent: 'classify_intent',
    sql: 'generate_sql',
    repair: 'repair_sql',
    answer: 'synthesize_answer',
  }
  const llmByStageIndex = new Map<number, typeof llmTraceItems>()
  const repairStageIndices = stageSteps
    .map((step, idx) => (step.node === 'repair_sql' ? idx : -1))
    .filter(idx => idx >= 0)
  let repairCursor = 0
  for (const item of llmTraceItems) {
    const targetNode = taskToNode[item.route || '']
    if (!targetNode) continue
    let stageIdx = -1
    if (targetNode === 'repair_sql' && repairStageIndices.length) {
      stageIdx = repairStageIndices[Math.min(repairCursor, repairStageIndices.length - 1)]
      if (item.status === 'completed') repairCursor += 1
    } else {
      stageIdx = stageSteps.findIndex(step => step.node === targetNode)
    }
    if (stageIdx >= 0) {
      const existing = llmByStageIndex.get(stageIdx) || []
      existing.push(item)
      llmByStageIndex.set(stageIdx, existing)
    }
  }
  const maxStepMs = Math.max(1, ...stageSteps.map(step => Math.max(0, step.duration_ms || 0)))
  const nodeCount = stageSteps.length
  const sqlValidated = response?.validation?.allowed === true
  const violations = response?.validation?.violations || []

  function toggleStep(key: string) {
    setExpandedSteps(prev => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Agent Inspector"
        description="Inspect execution timelines, MCP tool calls, SQL guardrails, and provider fallbacks for this session."
        badge={
          <Badge variant="outline">
            <LockKeyhole className="h-3 w-3 text-success" aria-hidden="true" />
            Sanitized trace only
          </Badge>
        }
      />

      {!response ? (
        <EmptyState
          icon={Activity}
          title="No agent run to inspect"
          description="The inspector displays sanitized execution traces for requests executed in this browser session. Run a question in the AI Workspace to inspect its workflow."
          action={
            <Button asChild size="sm">
              <Link href="/app/workspace">
                Open AI Workspace
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[270px_minmax(0,1fr)]">
          <aside className="h-fit min-w-0 overflow-hidden rounded-lg border border-border bg-card xl:sticky xl:top-[calc(var(--topbar-height)+20px)] xl:max-h-[calc(100vh-var(--topbar-height)-48px)] xl:overflow-y-auto scrollbar-thin">
            <div className="flex items-center justify-between border-b border-border bg-surface-2 px-3.5 py-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Session requests
              </span>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {history.length}
              </span>
            </div>
            <div className="divide-y divide-border" role="listbox" aria-label="Session agent requests">
              {history.map(item => {
                const isActive = response.request_id === item.request_id
                return (
                  <button
                    key={item.request_id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => {
                      setSelected(item.request_id)
                      setExpandedSteps({})
                    }}
                    className={cn(
                      'relative w-full px-3.5 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                      isActive ? 'bg-surface-2' : 'hover:bg-surface-2/60',
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 w-0.5 bg-primary"
                      />
                    )}
                    <div className="truncate text-xs font-medium text-foreground" title={item.question}>
                      {item.question}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="capitalize">{item.status.replaceAll('_', ' ')}</span>
                      <span className="font-mono tabular-nums">
                        {formatNumber(item.metrics.total_latency_ms)} ms
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </aside>

          <div className="min-w-0 space-y-5">
            <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span className="font-semibold uppercase tracking-wider">Request</span>
                    <code className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                      {response.request_id}
                    </code>
                    {response.intent && (
                      <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px]">
                        {response.intent}
                      </span>
                    )}
                  </div>
                  <h2 className="break-words text-sm font-semibold text-foreground sm:text-base">
                    {response.question}
                  </h2>
                </div>
                <StatusBadge status={response.status} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Total latency:{' '}
                  <strong className="font-mono font-medium text-foreground tabular-nums">
                    {formatNumber(response.metrics.total_latency_ms)} ms
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                  Model:{' '}
                  <strong className="font-mono font-medium text-foreground">
                    {response.metrics.model_identifier ||
                      ((response.metrics.cache_status === 'plan_hit' ||
                        response.metrics.cache_status === 'coalesced' ||
                        response.metrics.cache_status === 'not_applicable') &&
                      response.metrics.provider_attempts.length === 0
                        ? 'Not required'
                        : 'Unavailable')}
                  </strong>
                </span>
                {response.validation && (
                  <span className="inline-flex items-center gap-1.5">
                    {sqlValidated ? (
                      <LockKeyhole className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
                    )}
                    SQL validation:{' '}
                    <strong className={cn('font-medium', sqlValidated ? 'text-success' : 'text-destructive')}>
                      {sqlValidated ? 'Allowed' : 'Blocked'}
                    </strong>
                  </span>
                )}
                {response.metrics.cache_status && (
                  <span className="inline-flex items-center gap-1.5">
                    Plan cache:{' '}
                    <strong
                      className={cn(
                        'font-mono font-medium',
                        response.metrics.cache_status === 'plan_hit' || response.metrics.cache_status === 'coalesced'
                          ? 'text-success'
                          : 'text-foreground',
                      )}
                    >
                      {response.metrics.cache_status === 'plan_hit'
                        ? 'Hit (fresh execution)'
                        : response.metrics.cache_status === 'coalesced'
                          ? 'Coalesced (fresh execution)'
                          : response.metrics.cache_status === 'not_applicable'
                            ? 'Not applicable'
                            : 'Miss'}
                    </strong>
                  </span>
                )}
                {(response.metrics.skipped_llm_calls ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    LLM calls skipped:{' '}
                    <strong className="font-mono font-medium text-success tabular-nums">
                      {response.metrics.skipped_llm_calls}
                    </strong>
                  </span>
                )}
                {response.metrics.db_acquire_ms != null && (
                  <span className="inline-flex items-center gap-1.5">
                    DB acquire:{' '}
                    <strong className="font-mono font-medium text-foreground tabular-nums">
                      {formatNumber(response.metrics.db_acquire_ms, 1)} ms
                    </strong>
                  </span>
                )}
                {response.context && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      Turn:{' '}
                      <strong className="font-mono font-medium text-foreground">
                        {response.context.turn_type.replaceAll('_', ' ')}
                      </strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      Context:{' '}
                      <strong className="font-medium text-foreground">
                        {response.context.context_used ? 'Used' : 'Not used'}
                      </strong>
                    </span>
                  </>
                )}
              </div>
              {response.context?.context_used && response.context.resolved_question && (
                <p className="mt-2 rounded-md border border-border bg-surface-2/60 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <strong className="font-medium text-foreground">Resolved question:</strong>{' '}
                  {response.context.resolved_question}
                </p>
              )}
            </section>

            <KpiStrip
              items={[
                { label: 'Nodes', value: formatNumber(nodeCount), icon: GitBranch },
                { label: 'MCP calls', value: formatNumber(response.agent.tool_call_count), icon: Wrench },
                {
                  label: 'SQL repairs',
                  value: formatNumber(response.agent.retry_count),
                  icon: RefreshCw,
                  tone: response.agent.retry_count > 0 ? 'warning' : 'default',
                },
                {
                  label: 'Fallbacks',
                  value: formatNumber(response.metrics.fallback_count),
                  icon: Activity,
                  tone: response.metrics.fallback_count > 0 ? 'warning' : 'default',
                },
              ]}
            />

            <section className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-4 py-3">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-4 w-4 text-primary" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-foreground">Execution timeline</h2>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Measured backend durations · no hidden prompts or reasoning
                </span>
              </div>

              {stageSteps.length ? (
                <ol className="divide-y divide-border">
                  {stageSteps.map((step, index) => {
                    const stepKey = `${response.request_id}-${index}`
                    const isExpanded = Boolean(expandedSteps[stepKey])
                    const barPct = Math.max(2, Math.min(100, ((step.duration_ms || 0) / maxStepMs) * 100))
                    const label = step.node.replaceAll('_', ' ')
                    const nestedLlm = llmByStageIndex.get(index) || []
                    return (
                      <li key={stepKey} className="bg-card">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleStep(stepKey)}
                          className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:grid-cols-[minmax(0,1.4fr)_minmax(100px,0.8fr)_auto]"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}
                            <span
                              aria-hidden="true"
                              className={cn('h-2 w-2 shrink-0 rounded-full border-2', stepDotClass(step.status))}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-foreground">{label}</span>
                                {step.retry_attempt > 0 && (
                                  <Badge variant="warning">Repair #{step.retry_attempt}</Badge>
                                )}
                                {nestedLlm.length > 0 && (
                                  <Badge variant="outline">
                                    {nestedLlm.length} LLM {nestedLlm.length === 1 ? 'attempt' : 'attempts'}
                                  </Badge>
                                )}
                                {step.code && <Badge variant="warning">{step.code}</Badge>}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                                {step.tool && (
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <Wrench className="h-3 w-3" aria-hidden="true" />
                                    {step.tool}
                                  </span>
                                )}
                                {step.route && <span>Route: {step.route}</span>}
                              </div>
                            </div>
                          </div>

                          <div className="hidden h-1.5 w-full overflow-hidden rounded-full bg-surface-3 sm:block" aria-hidden="true">
                            <div
                              className={cn(
                                'h-full rounded-full',
                                step.status === 'failed'
                                  ? 'bg-destructive'
                                  : step.status === 'timeout'
                                    ? 'bg-warning'
                                    : 'bg-primary',
                              )}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>

                          <div className="flex items-center gap-2.5">
                            <StatusBadge status={step.status} showIcon={false} />
                            <span className="min-w-[68px] text-right font-mono text-[11px] text-muted-foreground tabular-nums">
                              {formatNumber(step.duration_ms, 1)} ms
                            </span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="space-y-3 border-t border-border bg-surface-2/40 px-4 py-3 text-xs">
                            <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                              <div>
                                <dt className="text-[11px] text-muted-foreground">Node</dt>
                                <dd className="mt-0.5 font-mono text-foreground">{step.node}</dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-muted-foreground">Status</dt>
                                <dd className="mt-0.5 capitalize text-foreground">{step.status.replaceAll('_', ' ')}</dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-muted-foreground">Tool</dt>
                                <dd className="mt-0.5 font-mono text-foreground">{step.tool || 'None'}</dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-muted-foreground">Route</dt>
                                <dd className="mt-0.5 font-mono text-foreground">{step.route || '—'}</dd>
                              </div>
                              <div>
                                <dt className="text-[11px] text-muted-foreground">Duration</dt>
                                <dd className="mt-0.5 font-mono text-foreground tabular-nums">
                                  {formatNumber(step.duration_ms, 2)} ms
                                </dd>
                              </div>
                            </dl>
                            {nestedLlm.length > 0 && (
                              <div className="rounded-md border border-border bg-card p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <span className="font-semibold text-foreground">Nested LLM attempts</span>
                                  <span className="text-muted-foreground">
                                    Overlapping duration inside parent stage — do not sum with node duration
                                  </span>
                                </div>
                                <ul className="mt-2 divide-y divide-border">
                                  {nestedLlm.map((llm, llmIdx) => (
                                    <li key={`${stepKey}-llm-${llmIdx}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[11px]">
                                      <span className="font-mono text-foreground">
                                        {llm.tool || 'provider'} ({llm.route || 'task'})
                                        {llm.code ? <span className="ml-2 text-warning">{llm.code}</span> : null}
                                      </span>
                                      <span className="flex items-center gap-2 font-mono text-muted-foreground tabular-nums">
                                        <StatusBadge status={llm.status} showIcon={false} />
                                        {formatNumber(llm.duration_ms, 1)} ms
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ol>
              ) : (
                <p className="px-4 py-6 text-xs text-muted-foreground">No execution trace was returned for this request.</p>
              )}
            </section>

            <section className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="border-b border-border bg-surface-2 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">Provider routing</h2>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Ordered LLM attempts reported for this request. Provider durations overlap with parent agent nodes and should not be summed with node timings.
                </p>
              </div>
              {response.metrics.provider_attempts.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Provider / Model</TableHead>
                      <TableHead>Task</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Latency</TableHead>
                      <TableHead className="text-right">Tokens (in / out)</TableHead>
                      <TableHead className="text-right">Est. cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {response.metrics.provider_attempts.map((attempt, index) => (
                      <TableRow key={`${attempt.provider}-${attempt.model}-${index}`}>
                        <TableCell className="whitespace-nowrap">
                          <span className="font-medium text-foreground">{attempt.provider}</span>
                          <span className="text-muted-foreground"> / </span>
                          <span className="font-mono text-xs text-muted-foreground">{attempt.model}</span>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{attempt.task}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={attempt.status} />
                            {attempt.reason && (
                              <span className="font-mono text-[11px] text-muted-foreground">{attempt.reason}</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {formatNumber(attempt.latency_ms)} ms
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                          {attempt.input_tokens ?? '—'} / {attempt.output_tokens ?? '—'}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                          {attempt.estimated_cost_usd != null ? `$${attempt.estimated_cost_usd}` : 'Unavailable'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="px-4 py-6 text-xs text-muted-foreground">This request did not report any model attempts.</p>
              )}
            </section>

            {(response.sql || violations.length > 0) && (
              <section className="space-y-3 rounded-lg border border-border bg-card p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">SQL guardrail inspection</h2>
                  {response.validation && (
                    <StatusBadge
                      status={sqlValidated ? 'approved' : 'rejected'}
                      label={sqlValidated ? 'Validated' : 'Rejected'}
                    />
                  )}
                </div>
                {response.sql && (
                  <SqlCodeBlock
                    sql={response.sql}
                    label={
                      sqlValidated
                        ? 'Validated SQL'
                        : response.validation
                          ? 'Rejected SQL'
                          : 'Proposed SQL (not validated)'
                    }
                    validated={sqlValidated}
                  />
                )}
                {violations.length > 0 && (
                  <ul className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs">
                    {violations.map((v, i) => (
                      <li key={`${v.code}-${i}`} className="flex flex-wrap items-baseline gap-2">
                        <code className="font-mono font-semibold text-destructive">{v.code}</code>
                        <span className="text-muted-foreground">{v.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
