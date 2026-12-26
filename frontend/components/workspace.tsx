'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookmarkPlus,
  CornerDownLeft,
  Database,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  PanelRightClose,
  PanelRightOpen,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useActiveConnection, useHistory } from '@/components/providers'
import { QueryResults, SqlBlock } from '@/components/query-results'
import { ErrorBanner } from '@/components/shared/error-banner'
import { PageHeader } from '@/components/shared/page-header'
import { StatusBadge } from '@/components/shared/status-badge'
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
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast } from '@/components/ui/sonner'
import { formatCellValue } from '@/lib/formatters'
import { CHINOOK_SUGGESTIONS, suggestionsForTables } from '@/lib/suggestions'
import type { AgentResponse, RecommendedChartType, SavedChartType } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'

function toSavedChartType(recommended?: RecommendedChartType | null): SavedChartType {
  if (!recommended || recommended === 'horizontal_bar') return 'bar'
  return recommended
}

export { CHINOOK_SUGGESTIONS as suggestions }

const CHART_TYPES: SavedChartType[] = ['bar', 'line', 'pie', 'scatter', 'kpi', 'table']

function friendlyErrorCopy(error: ApiError | Error): { title: string; message: string; retryable: boolean } {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'LLM_INVALID_MODEL':
        return { title: 'Model configuration error', message: 'The configured AI model is unavailable on the provider account. Contact an administrator.', retryable: false }
      case 'LLM_MALFORMED_OUTPUT':
        return { title: 'Unexpected model response', message: 'The AI provider returned an invalid structured response. Please retry your question.', retryable: true }
      case 'LLM_RATE_LIMIT':
        return { title: 'Rate limit reached', message: 'The provider temporarily throttled requests. Wait a moment and retry.', retryable: true }
      case 'VALIDATION_ERROR':
        return { title: 'Invalid request', message: error.message, retryable: false }
      case 'CLIENT_TIMEOUT':
        return { title: 'Request timed out', message: error.message, retryable: true }
      case 'CONNECTION_FAILED':
        return { title: 'Backend unreachable', message: error.message, retryable: true }
      default:
        if (error.status === 401 || error.status === 403) {
          return { title: 'Authorization required', message: 'Your session may have expired. Sign in again to continue.', retryable: false }
        }
        if (error.status === 400 || error.status === 413 || error.status === 422) {
          return { title: 'Invalid request', message: error.message, retryable: false }
        }
        return { title: 'Request failed', message: error.message, retryable: true }
    }
  }
  return { title: 'Request failed', message: 'The request could not be completed.', retryable: true }
}

function ExecutionDetailsContent({ latest, dialect }: { latest: AgentResponse | undefined; dialect?: string }) {
  if (!latest) {
    return (
      <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-border px-4 py-10 text-center">
        <ShieldCheck className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2.5 text-xs font-medium text-foreground">No execution yet</p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
          Run a question to inspect SQL validation, provider routing, token usage, and trace timings.
        </p>
      </div>
    )
  }

  const maxStepMs = Math.max(
    1,
    ...latest.agent.trace.filter(item => item.node !== 'llm_attempt').map(item => item.duration_ms),
  )

  const isVerifiedNoLlm =
    (latest.metrics.cache_status === 'plan_hit' ||
      latest.metrics.cache_status === 'coalesced' ||
      latest.metrics.cache_status === 'not_applicable') &&
    latest.metrics.provider_attempts.length === 0

  return (
    <Tabs defaultValue="summary" className="w-full">
      <TabsList className="w-full">
        <TabsTrigger value="summary" className="flex-1">Summary</TabsTrigger>
        <TabsTrigger value="trace" className="flex-1">Trace</TabsTrigger>
      </TabsList>

      <TabsContent value="summary" className="space-y-4">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
          <div className="bg-card p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Latency</div>
            <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
              {formatNumber(latest.metrics.total_latency_ms)} ms
            </div>
          </div>
          <div className="bg-card p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Provider</div>
            <div className="mt-1 truncate text-sm font-semibold">
              {isVerifiedNoLlm ? 'Not used (cache)' : latest.metrics.provider_attempts.at(-1)?.provider || 'Not used'}
            </div>
          </div>
        </div>

        <dl className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card text-xs">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Status</dt>
            <dd><StatusBadge status={latest.status} /></dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Model</dt>
            <dd className="max-w-[160px] truncate font-mono text-[11px]">
              {latest.metrics.model_identifier || (isVerifiedNoLlm ? 'Not required' : 'Unavailable')}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Tokens in / out</dt>
            <dd className="font-mono text-[11px] tabular-nums">
              {latest.metrics.input_tokens ?? '—'} / {latest.metrics.output_tokens ?? '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Estimated cost</dt>
            <dd className="font-mono text-[11px] tabular-nums">
              {latest.metrics.estimated_cost_usd != null
                ? `$${latest.metrics.estimated_cost_usd}`
                : isVerifiedNoLlm
                  ? '$0.00'
                  : 'Unavailable'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">SQL validation</dt>
            <dd className={cn('font-medium', latest.validation?.allowed ? 'text-success' : latest.validation ? 'text-destructive' : 'text-muted-foreground')}>
              {latest.validation?.allowed ? 'Approved' : latest.validation ? 'Rejected' : 'Not run'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Repair attempts</dt>
            <dd className="font-mono text-[11px] tabular-nums">{latest.agent.retry_count}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">MCP tool calls</dt>
            <dd className="font-mono text-[11px] tabular-nums">{latest.agent.tool_call_count}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Fallbacks</dt>
            <dd className="font-mono text-[11px] tabular-nums">{latest.metrics.fallback_count}</dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">Plan cache</dt>
            <dd className={cn('font-mono text-[11px]', latest.metrics.cache_status === 'plan_hit' || latest.metrics.cache_status === 'coalesced' ? 'text-success' : 'text-muted-foreground')}>
              {latest.metrics.cache_status === 'plan_hit'
                ? 'Hit (fresh rows)'
                : latest.metrics.cache_status === 'coalesced'
                  ? 'Coalesced (fresh rows)'
                  : latest.metrics.cache_status === 'not_applicable'
                    ? 'Not applicable'
                    : 'Miss'}
            </dd>
          </div>
          {(latest.metrics.skipped_llm_calls ?? 0) > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-muted-foreground">LLM calls skipped</dt>
              <dd className="font-mono text-[11px] text-success tabular-nums">{latest.metrics.skipped_llm_calls}</dd>
            </div>
          )}
          {latest.metrics.db_acquire_ms != null && (
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-muted-foreground">DB acquire</dt>
              <dd className="font-mono text-[11px] tabular-nums">{formatNumber(latest.metrics.db_acquire_ms, 1)} ms</dd>
            </div>
          )}
        </dl>

        {latest.sql && <SqlBlock sql={latest.sql} dialect={dialect} />}

        {latest.metrics.provider_attempts.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Provider route</div>
            <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
              {latest.metrics.provider_attempts.map((attempt, index) => (
                <div key={index} className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]">
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">{attempt.provider}</span>
                    <span className="text-muted-foreground"> · {attempt.task}</span>
                  </div>
                  <span className={cn('shrink-0 font-mono', attempt.status === 'failed' ? 'text-destructive' : 'text-success')}>
                    {attempt.status}
                    {attempt.reason ? ` (${attempt.reason})` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </TabsContent>

      <TabsContent value="trace" className="space-y-3">
        <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
          {latest.agent.trace.filter(step => step.node !== 'llm_attempt').length ? (
            latest.agent.trace
              .filter(step => step.node !== 'llm_attempt')
              .map((step, index) => {
                const widthPct = Math.max(4, Math.round((step.duration_ms / maxStepMs) * 100))
                return (
                  <div key={`${step.node}-${index}`} className="space-y-1 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-mono text-[11px] font-medium text-foreground">
                        {step.node.replaceAll('_', ' ')}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {formatNumber(step.duration_ms, 1)} ms
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div
                        className={cn('h-full rounded-full', step.status === 'failed' ? 'bg-destructive' : 'bg-primary')}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    {(step.tool || step.code) && (
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                        {step.tool && (
                          <span className="inline-flex items-center gap-1">
                            <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
                            {step.tool}
                          </span>
                        )}
                        {step.code && <span className="font-mono text-warning">{step.code}</span>}
                      </div>
                    )}
                  </div>
                )
              })
          ) : (
            <p className="p-4 text-xs text-muted-foreground">No node trace returned.</p>
          )}
        </div>
        <Button size="sm" variant="outline" asChild className="w-full">
          <Link href={`/app/inspector?req=${encodeURIComponent(latest.request_id)}`}>
            Open Agent Inspector
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </TabsContent>
    </Tabs>
  )
}

export function Workspace() {
  const queryClient = useQueryClient()
  const { history, add, conversationId, resetConversation } = useHistory()
  const { activeConnectionId } = useActiveConnection()
  const [question, setQuestion] = useState('')
  const [chartOverrides, setChartOverrides] = useState<Record<string, 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'>>({})
  const [error, setError] = useState<{ title: string; message: string; retryable: boolean } | null>(null)
  const [cancelledNote, setCancelledNote] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [lastQuestion, setLastQuestion] = useState('')
  const [requestConnections, setRequestConnections] = useState<Record<string, string>>({})
  const [panelOpen, setPanelOpen] = useState(true)
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false)
  const [savedNotices, setSavedNotices] = useState<Record<string, string>>({})
  const [chartDialogOpen, setChartDialogOpen] = useState(false)
  const [chartTarget, setChartTarget] = useState<AgentResponse | null>(null)
  const [chartTitle, setChartTitle] = useState('')
  const [chartType, setChartType] = useState<SavedChartType>('bar')
  const [dashboardMode, setDashboardMode] = useState<'none' | 'existing' | 'new'>('none')
  const [selectedDashboardId, setSelectedDashboardId] = useState('')
  const [newDashboardTitle, setNewDashboardTitle] = useState('')
  const [newDashboardDescription, setNewDashboardDescription] = useState('')
  const [chartFormError, setChartFormError] = useState<string | null>(null)
  const [hasCreatedDashboard, setHasCreatedDashboard] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const inFlightRef = useRef(false)
  const prevConnectionRef = useRef(activeConnectionId)
  const requestEpochRef = useRef(0)
  const saveChartInFlightRef = useRef(false)
  const pendingSaveRef = useRef<{
    targetRequestId: string
    savedQueryId?: string
    visualizationId?: string
    dashboardId?: string
    dashboardTitle?: string
  } | null>(null)

  const tablesQuery = useQuery({
    queryKey: ['tables', activeConnectionId],
    queryFn: ({ signal }) => api.tables(signal, activeConnectionId),
    retry: false,
  })
  const accountQuery = useQuery({
    queryKey: ['account'],
    queryFn: ({ signal }) => api.account(signal),
    retry: false,
    staleTime: 60_000,
  })
  const dashboardsQuery = useQuery({
    queryKey: ['dashboards'],
    queryFn: ({ signal }) => api.dashboards(signal),
    enabled: chartDialogOpen,
    retry: false,
  })
  const preferredChart = accountQuery.data?.default_chart_type || 'auto'
  const activeDbName =
    tablesQuery.data?.database.database_name || (activeConnectionId === 'demo' ? 'Chinook Demo' : 'Connected database')
  const activeDialect = tablesQuery.data?.database.database_type?.toLowerCase()
  const suggestedPrompts = suggestionsForTables(tablesQuery.data?.tables.map(table => table.name))

  useEffect(() => {
    const preset = new URLSearchParams(window.location.search).get('q')
    if (!preset) return
    const id = window.setTimeout(() => setQuestion(preset.slice(0, 2000)), 0)
    return () => window.clearTimeout(id)
  }, [])

  useEffect(() => {
    if (prevConnectionRef.current === activeConnectionId) return
    prevConnectionRef.current = activeConnectionId
    requestEpochRef.current += 1
    abortRef.current?.abort()
    inFlightRef.current = false
    const id = window.setTimeout(() => {
      setChartOverrides({})
      setRequestConnections({})
      setSavedNotices({})
      setError(null)
      setCancelledNote(false)
      setLastQuestion('')
      setChartTarget(null)
      setChartDialogOpen(false)
      setChartTitle('')
      setDashboardMode('none')
      setSelectedDashboardId('')
      setNewDashboardTitle('')
      setNewDashboardDescription('')
      setChartFormError(null)
      setHasCreatedDashboard(false)
      pendingSaveRef.current = null
      saveChartInFlightRef.current = false
    }, 0)
    return () => window.clearTimeout(id)
  }, [activeConnectionId])

  const mutation = useMutation({
    mutationFn: ({ text, connectionId, sessionId, signal }: { text: string; connectionId: string; sessionId: string; epoch: number; signal: AbortSignal }) =>
      api.ask(text, signal, connectionId, sessionId),
    onSuccess: (response, variables) => {
      if (
        variables.signal.aborted ||
        variables.epoch !== requestEpochRef.current ||
        variables.connectionId !== prevConnectionRef.current
      ) {
        return
      }
      setRequestConnections(prev => ({ ...prev, [response.request_id]: variables.connectionId }))
      if (response.context?.turn_type === 'reset') {
        requestEpochRef.current += 1
        setChartOverrides({})
        setSavedNotices({})
        setChartTarget(null)
        setChartDialogOpen(false)
        setRequestConnections({})
        resetConversation()
        toast.success('Started a new conversation')
        return
      }
      if (response.context?.turn_type === 'presentation_only' && response.context.requested_chart_type) {
        const mapped = response.context.requested_chart_type === 'horizontal_bar'
          ? 'bar'
          : response.context.requested_chart_type
        const target = history.find(item => item.result != null)
        if (target) {
          setChartOverrides(prev => ({ ...prev, [target.request_id]: mapped }))
        }
      }
      add(response)
      setError(null)
      setCancelledNote(false)
      void queryClient.invalidateQueries({ queryKey: ['workspace-history'] })
    },
    onError: (err, variables) => {
      if (
        variables.epoch !== requestEpochRef.current ||
        variables.connectionId !== prevConnectionRef.current
      ) {
        return
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        setCancelledNote(true)
        return
      }
      const copy = friendlyErrorCopy(err as Error)
      if (!copy.retryable) setQuestion(variables.text)
      setError(copy)
    },
    onSettled: (_data, _err, variables) => {
      if (variables.epoch === requestEpochRef.current) {
        inFlightRef.current = false
      }
    },
  })

  useEffect(() => {
    if (!mutation.isPending) return
    const started = Date.now()
    const reset = window.setTimeout(() => setElapsedSeconds(0), 0)
    const id = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => {
      window.clearTimeout(reset)
      window.clearInterval(id)
    }
  }, [mutation.isPending])

  const saveQueryMutation = useMutation({
    mutationFn: (item: AgentResponse) => {
      const resolvedQuestion = item.context?.resolved_question || item.question
      return api.createSavedQuery({
        title: resolvedQuestion.slice(0, 80),
        question: resolvedQuestion,
        sql_text: item.status === 'completed' ? item.sql : null,
        connection_id: requestConnections[item.request_id] || activeConnectionId,
      })
    },
    onSuccess: (_saved, item) => {
      setSavedNotices(prev => ({ ...prev, [item.request_id]: 'Saved to your Saved Queries library.' }))
      toast.success('Query saved to library')
      void queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
    },
    onError: err => {
      const msg = err instanceof ApiError ? err.message : 'Could not save query.'
      setError({ title: 'Save failed', message: msg, retryable: false })
      toast.error(msg)
    },
  })

  function resetChartDialog() {
    setChartDialogOpen(false)
    setChartTarget(null)
    setChartTitle('')
    setDashboardMode('none')
    setSelectedDashboardId('')
    setNewDashboardTitle('')
    setNewDashboardDescription('')
    setChartFormError(null)
    setHasCreatedDashboard(false)
    pendingSaveRef.current = null
    saveChartInFlightRef.current = false
  }

  function openChartDialog(item: AgentResponse) {
    const resolvedQuestion = item.context?.resolved_question || item.question
    setChartTarget(item)
    setChartTitle(resolvedQuestion.slice(0, 80))
    setChartType(toSavedChartType(chartOverrides[item.request_id] || item.analysis?.recommended_chart.type))
    setDashboardMode('none')
    setSelectedDashboardId('')
    setNewDashboardTitle('')
    setNewDashboardDescription('')
    setChartFormError(null)
    setHasCreatedDashboard(false)
    pendingSaveRef.current = { targetRequestId: item.request_id }
    saveChartInFlightRef.current = false
    setChartDialogOpen(true)
  }

  const saveChartMutation = useMutation({
    mutationFn: async (item: AgentResponse) => {
      const resolvedQuestion = item.context?.resolved_question || item.question
      const effectiveTitle = chartTitle.trim() || resolvedQuestion.slice(0, 80)
      const rec = item.analysis?.recommended_chart
      const initial = pendingSaveRef.current
      let progress =
        initial && initial.targetRequestId === item.request_id
          ? { ...initial }
          : { targetRequestId: item.request_id }
      pendingSaveRef.current = progress

      if (dashboardMode === 'existing' && !selectedDashboardId) {
        throw new Error('Select a dashboard or choose Library only.')
      }
      if (dashboardMode === 'new' && !newDashboardTitle.trim() && !progress.dashboardId) {
        throw new Error('Enter a title for the new dashboard.')
      }

      let savedQueryId = progress.savedQueryId
      if (!savedQueryId) {
        const saved = await api.createSavedQuery({
          title: effectiveTitle,
          question: resolvedQuestion,
          sql_text: item.status === 'completed' ? item.sql : null,
          connection_id: requestConnections[item.request_id] || activeConnectionId,
        })
        savedQueryId = saved.id
        progress = { ...progress, savedQueryId }
        pendingSaveRef.current = progress
      }

      let visualizationId = progress.visualizationId
      if (!visualizationId) {
        const viz = await api.createVisualization({
          saved_query_id: savedQueryId,
          title: effectiveTitle,
          chart_type: chartType,
          ...(rec && (rec.x_key || rec.y_key)
            ? { config: { x_key: rec.x_key ?? null, y_key: rec.y_key ?? null } }
            : {}),
        })
        visualizationId = viz.id
        progress = { ...progress, visualizationId }
        pendingSaveRef.current = progress
      }

      let attachedDashboardId: string | null = null
      let attachedDashboardTitle: string | null = null

      if (dashboardMode === 'existing') {
        const existingDash = (dashboardsQuery.data || []).find(d => d.id === selectedDashboardId)
        attachedDashboardId = selectedDashboardId
        attachedDashboardTitle = existingDash?.title || 'selected dashboard'
        await api.addDashboardItem(selectedDashboardId, {
          visualization_id: visualizationId,
          width: 'half',
        })
      } else if (dashboardMode === 'new') {
        let createdDashboardId = progress.dashboardId
        if (!createdDashboardId) {
          const created = await api.createDashboard({
            title: newDashboardTitle.trim(),
            description: newDashboardDescription.trim() || null,
          })
          createdDashboardId = created.id
          progress = { ...progress, dashboardId: created.id, dashboardTitle: created.title }
          pendingSaveRef.current = progress
          setHasCreatedDashboard(true)
        }
        attachedDashboardId = createdDashboardId
        attachedDashboardTitle = progress.dashboardTitle || newDashboardTitle.trim()
        await api.addDashboardItem(attachedDashboardId, {
          visualization_id: visualizationId,
          width: 'half',
        })
      }

      return {
        mode: dashboardMode,
        dashboardId: attachedDashboardId,
        dashboardTitle: attachedDashboardTitle,
      }
    },
    onSuccess: (outcome, item) => {
      resetChartDialog()
      const noticeText =
        outcome.mode === 'existing'
          ? `Visualization saved and added to “${outcome.dashboardTitle}”.`
          : outcome.mode === 'new'
            ? `Visualization saved to new dashboard “${outcome.dashboardTitle}”.`
            : 'Visualization saved. Add it to any personal dashboard.'
      setSavedNotices(prev => ({ ...prev, [item.request_id]: noticeText }))
      toast.success(
        outcome.mode === 'none'
          ? 'Visualization saved'
          : `Saved to “${outcome.dashboardTitle}”`,
      )
      void queryClient.invalidateQueries({ queryKey: ['saved-queries'] })
      void queryClient.invalidateQueries({ queryKey: ['visualizations'] })
      if (outcome.dashboardId) {
        void queryClient.invalidateQueries({ queryKey: ['dashboards'] })
        void queryClient.invalidateQueries({ queryKey: ['dashboard', outcome.dashboardId] })
      }
    },
    onError: err => {
      const msg = err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Could not save visualization.'
      setChartFormError(msg)
      toast.error(msg)
    },
    onSettled: () => {
      saveChartInFlightRef.current = false
    },
  })

  function submitSaveChart() {
    if (!chartTarget || saveChartInFlightRef.current || saveChartMutation.isPending) return
    if (!chartTitle.trim()) {
      setChartFormError('Enter a visualization title.')
      return
    }
    if (dashboardMode === 'existing' && !selectedDashboardId) {
      setChartFormError('Select an existing dashboard or switch mode.')
      return
    }
    if (dashboardMode === 'new' && !newDashboardTitle.trim() && !pendingSaveRef.current?.dashboardId) {
      setChartFormError('Enter a title for the new dashboard.')
      return
    }
    setChartFormError(null)
    saveChartInFlightRef.current = true
    saveChartMutation.mutate(chartTarget)
  }

  const latest = history[0]
  const latestWithResult = history.find(item => item.result != null)
  const latestContext = latest?.context
  const activeTurnCount = latestContext?.context_turn_count ?? 0
  const awaitingClarification = Boolean(latestContext?.pending_clarification)

  function handleNewConversation() {
    const oldSession = conversationId
    requestEpochRef.current += 1
    abortRef.current?.abort()
    inFlightRef.current = false
    setChartOverrides({})
    setRequestConnections({})
    setError(null)
    setCancelledNote(false)
    setSavedNotices({})
    setLastQuestion('')
    setQuestion('')
    resetChartDialog()
    resetConversation()
    void api.resetConversation(oldSession, activeConnectionId).catch(() => undefined)
  }

  function send(text = question) {
    // Collapse multiline composer line breaks/tabs so Shift+Enter works with strict backend control-character validation.
    const normalized = text.replace(/\s*\r?\n\s*/g, ' ').replace(/\t+/g, ' ').trim()
    if (!normalized || mutation.isPending || inFlightRef.current) return
    inFlightRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    setLastQuestion(normalized)
    setQuestion('')
    setError(null)
    setCancelledNote(false)
    mutation.mutate({
      text: normalized,
      connectionId: activeConnectionId,
      sessionId: conversationId,
      epoch: requestEpochRef.current,
      signal: controller.signal,
    })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    send()
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI Workspace"
        description={`Querying ${activeDbName} with server-enforced SQL validation and read-only execution.`}
        badge={<StatusBadge status="connected" label="Guardrailed" showIcon />}
        actions={
          <>
            {history.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleNewConversation}
                disabled={mutation.isPending}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                New conversation
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMobileDetailsOpen(true)}
              className="xl:hidden"
            >
              <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Details
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPanelOpen(open => !open)}
              className="hidden xl:inline-flex"
            >
              {panelOpen ? (
                <>
                  <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide details
                </>
              ) : (
                <>
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  Execution details
                </>
              )}
            </Button>
          </>
        }
      />

      <div
        className={cn(
          'grid items-start gap-5',
          panelOpen ? 'xl:grid-cols-[minmax(0,1fr)_360px]' : 'grid-cols-1',
        )}
      >
        {/* Main Conversation & Results Column */}
        <div className="flex min-w-0 flex-col gap-4">
          <div aria-live="polite" className="space-y-4">
            {!history.length && !mutation.isPending && (
              <div className="rounded-lg border border-border bg-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Start an analysis</h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Ask a plain-language question about approved tables in <span className="font-medium text-foreground">{activeDbName}</span>. DataPilot generates validated, read-only SQL, summarizes key findings, and picks an appropriate chart.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                    <Database className="h-3 w-3 text-primary" aria-hidden="true" />
                    {activeDbName}
                  </span>
                </div>

                {suggestedPrompts.length > 0 && (
                  <div className="mt-5 grid gap-2 sm:grid-cols-2">
                    {suggestedPrompts.map((text, idx) => (
                      <button
                        key={text}
                        type="button"
                        onClick={() => setQuestion(text)}
                        className={cn(
                          'group flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2.5 text-left text-xs text-foreground transition-colors hover:border-border-strong hover:bg-surface-2/60',
                          suggestedPrompts.length % 2 === 1 && idx === suggestedPrompts.length - 1 && 'sm:col-span-2',
                        )}
                      >
                        <span className="leading-snug">{text}</span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}

                <p className="mt-4 border-t border-border pt-3 text-[11px] text-muted-foreground">
                  Read-only AST-validated execution. Session context retains validated query metadata only (no raw result rows).
                </p>
              </div>
            )}

            {history
              .slice()
              .reverse()
              .map(item => (
                <article key={item.request_id} className="space-y-3 border-b border-border pb-4 last:border-b-0">
                  {/* User question */}
                  <div className="flex justify-end">
                    <div className="max-w-[90%] rounded-lg border border-border bg-surface-2 px-3.5 py-2 text-sm text-foreground">
                      {item.question}
                    </div>
                  </div>

                  {/* Assistant response */}
                  <div className="space-y-2.5 rounded-lg border border-border bg-card px-4 py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        <span className="text-xs font-semibold text-foreground">DataPilot</span>
                        <StatusBadge status={item.status} />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground tabular-nums">
                        <span>{formatNumber(item.metrics.total_latency_ms)} ms</span>
                        <span>·</span>
                        <span>{item.agent.tool_call_count} tools</span>
                        {(item.metrics.cache_status === 'plan_hit' || item.metrics.cache_status === 'coalesced') && (
                          <>
                            <span>·</span>
                            <span className="text-success">
                              {item.metrics.cache_status === 'coalesced' ? 'plan coalesced' : 'plan cached'}
                            </span>
                          </>
                        )}
                        {item.metrics.fallback_count > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-warning">
                              {item.metrics.fallback_count} fallback{item.metrics.fallback_count === 1 ? '' : 's'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{item.answer}</p>

                    {item.context?.context_used && item.context.resolved_question && (
                      <p className="rounded-md border border-border/80 bg-surface-2/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">Resolved as:</span>{' '}
                        {item.context.resolved_question}
                      </p>
                    )}

                    {item.status === 'completed' &&
                      item.analysis &&
                      item.analysis.pattern !== 'scalar' &&
                      item.analysis.kpis.length > 0 && (
                        <div
                          className={cn(
                            'grid gap-px overflow-hidden rounded-md border border-border bg-border',
                            item.analysis.kpis.length === 1
                              ? 'grid-cols-1 sm:max-w-xs'
                              : item.analysis.kpis.length === 2
                                ? 'grid-cols-2'
                                : 'grid-cols-2 sm:grid-cols-3',
                          )}
                        >
                          {item.analysis.kpis.map(kpi => (
                            <div key={kpi.label} className="bg-surface-2/60 px-3 py-2">
                              <div className="truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                {kpi.label}
                              </div>
                              <div className="mt-0.5 truncate font-mono text-sm font-semibold text-foreground tabular-nums">
                                {formatCellValue(kpi.value, kpi.label, kpi.unit)}
                              </div>
                              {kpi.detail && (
                                <div className="truncate text-[11px] text-muted-foreground">{kpi.detail}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                    {item.status === 'completed' &&
                      item.analysis &&
                      item.analysis.pattern !== 'scalar' &&
                      item.analysis.insights.length > 0 && (
                      <div className="space-y-1.5 border-t border-border pt-2.5">
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          <Lightbulb className="h-3 w-3 text-primary" aria-hidden="true" />
                          Key insights
                        </div>
                        <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                          {item.analysis.insights.map((insight, idx) => (
                            <li key={`${insight.label}-${idx}`} className="flex items-baseline gap-1.5">
                              <span aria-hidden="true" className="text-primary">•</span>
                              <span>
                                <strong className="font-medium text-foreground">{insight.label}:</strong>{' '}
                                {insight.description}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {item.status === 'completed' && item.analysis && item.analysis.warnings.length > 0 && (
                      <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <div className="space-y-0.5">
                          {item.analysis.warnings.map((warning, idx) => (
                            <p key={idx}>{warning}</p>
                          ))}
                        </div>
                      </div>
                    )}

                    {item.validation && !item.validation.allowed && (
                      <p role="alert" className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        SQL blocked by policy: {item.validation.violations.map(v => v.code).join(', ')}
                      </p>
                    )}
                  </div>

                  {/* Per-turn query results kept inside their original turn (never replaced or inherited by clarifications) */}
                  {item.status === 'completed' && item.result && (
                    <div className="space-y-2">
                      {error && latestWithResult?.request_id === item.request_id && (
                        <p className="text-[11px] font-medium text-muted-foreground">
                          Showing results from the previous completed query: “{item.question}”
                        </p>
                      )}
                      <QueryResults
                        key={`${item.request_id}-${chartOverrides[item.request_id] || 'auto'}`}
                        response={item}
                        preferredChart={preferredChart}
                        forcedChart={chartOverrides[item.request_id] || null}
                      />
                    </div>
                  )}

                  {/* Per-turn actions bound strictly to this turn's own query/results */}
                  {item.status === 'completed' && item.result && (
                    <div className="flex flex-wrap items-center gap-2">
                      {error && latestWithResult?.request_id === item.request_id && (
                        <span className="text-[11px] text-muted-foreground">
                          Previous query actions:
                        </span>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={saveQueryMutation.isPending && saveQueryMutation.variables?.request_id === item.request_id}
                        onClick={() => {
                          setSavedNotices(prev => {
                            const next = { ...prev }
                            delete next[item.request_id]
                            return next
                          })
                          saveQueryMutation.mutate(item)
                        }}
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {saveQueryMutation.isPending && saveQueryMutation.variables?.request_id === item.request_id ? 'Saving…' : 'Save query'}
                      </Button>
                      {item.sql && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openChartDialog(item)}
                        >
                          <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                          Save visualization
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/app/inspector?req=${encodeURIComponent(item.request_id)}`}>
                          Inspect trace
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                      {savedNotices[item.request_id] && (
                        <span role="status" className="text-xs text-success">
                          {savedNotices[item.request_id]}
                        </span>
                      )}
                    </div>
                  )}
                </article>
              ))}

            {mutation.isPending && (
              <div className="space-y-3" data-testid="pending-turn">
                {lastQuestion && (
                  <div className="flex justify-end">
                    <div className="max-w-[90%] rounded-lg border border-border bg-surface-2 px-3.5 py-2 text-sm text-foreground">
                      {lastQuestion}
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3.5 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
                  <span className="tabular-nums">
                    Waiting for the agent response{elapsedSeconds > 0 ? ` (${elapsedSeconds}s)` : '…'}
                  </span>
                </div>
              </div>
            )}

            {cancelledNote && (
              <div role="status" className="rounded-md border border-border bg-surface-2 px-3.5 py-2 text-xs text-muted-foreground">
                Request cancelled. No new query was executed after cancellation.
              </div>
            )}

            {error && (
              <ErrorBanner
                title={error.title}
                message={error.message}
                onRetry={error.retryable && lastQuestion ? () => send(lastQuestion) : undefined}
              />
            )}
          </div>

          {/* Query Composer (normal flow below results/actions so it never overlaps charts or buttons on any viewport) */}
          <div className="pt-1">
            <div className="rounded-xl border border-border bg-card shadow-[var(--shadow)] focus-within:border-ring">
              <form onSubmit={submit} className="p-3">
                <label htmlFor="analytics-question" className="sr-only">
                  Ask an analytics question
                </label>
                <textarea
                  id="analytics-question"
                  value={question}
                  onChange={event => setQuestion(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      send()
                    }
                  }}
                  placeholder={
                    awaitingClarification
                      ? 'Reply to clarify your question…'
                      : history.length > 0
                        ? `Ask a follow-up or a new question about ${activeDbName}…`
                        : `Ask a question or follow up on ${activeDbName}…`
                  }
                  maxLength={2000}
                  rows={2}
                  disabled={mutation.isPending}
                  className="w-full resize-none border-0 bg-transparent px-1 py-1 text-sm text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                    {awaitingClarification ? (
                      <span className="font-medium text-warning">Awaiting clarification</span>
                    ) : activeTurnCount > 0 ? (
                      <span className="font-medium text-primary">
                        Context active · {activeTurnCount} turn{activeTurnCount === 1 ? '' : 's'}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1.5 font-mono">
                      <Database className="h-3 w-3 text-primary" aria-hidden="true" />
                      {activeDbName}
                    </span>
                    <span className="hidden items-center gap-1 sm:inline-flex">
                      <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
                      Enter to send · Shift+Enter newline
                    </span>
                  </div>
                  {mutation.isPending ? (
                    <Button size="sm" variant="outline" type="button" onClick={() => abortRef.current?.abort()}>
                      <Square className="h-3 w-3" aria-hidden="true" />
                      Cancel
                    </Button>
                  ) : (
                    <Button size="sm" disabled={!question.trim()} type="submit">
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      Ask DataPilot
                    </Button>
                  )}
                </div>
              </form>
            </div>
          </div>
        </div>

        {/* Desktop Collapsible Execution Details Rail */}
        {panelOpen && (
          <aside
            aria-label="Execution details"
            className="hidden space-y-3 rounded-lg border border-border bg-card p-4 xl:sticky xl:top-[calc(var(--topbar-height)+20px)] xl:block"
          >
            <div className="flex items-center justify-between border-b border-border pb-2.5">
              <h2 className="text-xs font-semibold text-foreground">Execution details</h2>
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                This session
              </span>
            </div>
            <ExecutionDetailsContent latest={latest} dialect={activeDialect} />
          </aside>
        )}
      </div>

      {/* Mobile / Tablet Execution Details Sheet */}
      <Sheet open={mobileDetailsOpen} onOpenChange={setMobileDetailsOpen}>
        <SheetContent side="right" className="w-[360px] overflow-y-auto scrollbar-thin">
          <SheetHeader>
            <SheetTitle>Execution details</SheetTitle>
          </SheetHeader>
          <div className="mt-2">
            <ExecutionDetailsContent latest={latest} dialect={activeDialect} />
          </div>
        </SheetContent>
      </Sheet>

      {/* Save Visualization Dialog */}
      <Dialog
        open={chartDialogOpen}
        onOpenChange={open => {
          if (open) setChartDialogOpen(true)
          else resetChartDialog()
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save visualization</DialogTitle>
            <DialogDescription>
              Save this chart to your library, attach it to an existing dashboard, or create a new dashboard right away.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="viz-title">Title</Label>
              <Input
                id="viz-title"
                value={chartTitle}
                maxLength={120}
                onChange={event => {
                  setChartTitle(event.target.value)
                  setChartFormError(null)
                }}
                placeholder="Revenue by country"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="viz-type">Chart type</Label>
              <Select value={chartType} onValueChange={value => setChartType(value as SavedChartType)}>
                <SelectTrigger id="viz-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHART_TYPES.map(type => (
                    <SelectItem key={type} value={type} className="capitalize">
                      {type}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              <span className="text-xs font-medium text-foreground">Dashboard assignment</span>
              <div
                role="group"
                aria-label="Dashboard assignment mode"
                className="grid grid-cols-3 gap-1 rounded-md border border-border bg-surface-2 p-1"
              >
                {(
                  [
                    ['none', 'Library only'],
                    ['existing', 'Existing dashboard'],
                    ['new', 'New dashboard'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={dashboardMode === mode}
                    disabled={saveChartMutation.isPending}
                    onClick={() => {
                      setDashboardMode(mode)
                      setChartFormError(null)
                      setHasCreatedDashboard(false)
                      if (pendingSaveRef.current) {
                        const { targetRequestId, savedQueryId, visualizationId } = pendingSaveRef.current
                        pendingSaveRef.current = { targetRequestId, savedQueryId, visualizationId }
                      }
                    }}
                    className={cn(
                      'rounded-sm px-2 py-1.5 text-[11px] font-medium transition-colors',
                      dashboardMode === mode
                        ? 'bg-card text-foreground shadow-[var(--shadow)]'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {dashboardMode === 'existing' && (
                <div className="space-y-1.5 pt-1">
                  {dashboardsQuery.isPending ? (
                    <p className="text-[11px] text-muted-foreground">Loading dashboards…</p>
                  ) : dashboardsQuery.isError ? (
                    <ErrorBanner
                      title="Could not load dashboards"
                      message="Retry loading dashboards, or create a new one instead."
                      onRetry={() => void dashboardsQuery.refetch()}
                    />
                  ) : !(dashboardsQuery.data || []).length ? (
                    <p className="rounded-md border border-dashed border-border bg-surface-2/40 px-3 py-2 text-[11px] text-muted-foreground">
                      No dashboards yet. Switch to New dashboard to create one and attach this chart.
                    </p>
                  ) : (
                    <>
                      <Label htmlFor="viz-dashboard">Select dashboard</Label>
                      <Select
                        value={selectedDashboardId}
                        onValueChange={value => {
                          setSelectedDashboardId(value)
                          setChartFormError(null)
                        }}
                      >
                        <SelectTrigger id="viz-dashboard" aria-label="Select dashboard">
                          <SelectValue placeholder="Choose a dashboard…" />
                        </SelectTrigger>
                        <SelectContent>
                          {(dashboardsQuery.data || []).map(dash => (
                            <SelectItem key={dash.id} value={dash.id}>
                              {dash.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </div>
              )}

              {dashboardMode === 'new' && (
                <div className="space-y-2.5 pt-1">
                  <div className="space-y-1.5">
                    <Label htmlFor="viz-new-dash-title">Dashboard title</Label>
                    <Input
                      id="viz-new-dash-title"
                      maxLength={120}
                      value={newDashboardTitle}
                      onChange={event => {
                        setNewDashboardTitle(event.target.value)
                        setChartFormError(null)
                      }}
                      placeholder="Executive Overview"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="viz-new-dash-desc">Description (optional)</Label>
                    <Input
                      id="viz-new-dash-desc"
                      maxLength={1000}
                      value={newDashboardDescription}
                      onChange={event => setNewDashboardDescription(event.target.value)}
                      placeholder="Key KPIs and category trends"
                    />
                  </div>
                </div>
              )}
            </div>

            {chartFormError && (
              <p role="alert" className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {chartFormError}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saveChartMutation.isPending} onClick={resetChartDialog}>
              Cancel
            </Button>
            <Button
              disabled={
                !chartTarget ||
                !chartTitle.trim() ||
                saveChartMutation.isPending ||
                (dashboardMode === 'existing' && (dashboardsQuery.isPending || !selectedDashboardId)) ||
                (dashboardMode === 'new' && !newDashboardTitle.trim() && !hasCreatedDashboard)
              }
              onClick={submitSaveChart}
            >
              {saveChartMutation.isPending
                ? 'Saving…'
                : dashboardMode === 'none'
                  ? 'Save visualization'
                  : dashboardMode === 'existing'
                    ? 'Save & add to dashboard'
                    : 'Create & save chart'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
