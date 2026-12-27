'use client'

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { ErrorBanner } from '@/components/shared/error-banner'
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
import { toast } from '@/components/ui/sonner'
import type { ChartConfig, SavedChartType } from '@/lib/types'
import { cn } from '@/lib/utils'

const CHART_TYPES: SavedChartType[] = ['bar', 'line', 'pie', 'scatter', 'kpi', 'table']

export type SaveDashboardMode = 'none' | 'existing' | 'new'

export interface SaveVisualizationOutcome {
  targetKey: string
  mode: SaveDashboardMode
  dashboardId: string | null
  dashboardTitle: string | null
}

interface SaveVisualizationDialogProps {
  open: boolean
  targetKey: string | null
  initialTitle: string
  initialChartType: SavedChartType
  description?: string
  existingSavedQueryId?: string | null
  savedQueryPayload?: {
    question: string
    sql_text: string | null
    connection_id: string
  } | null
  chartConfig?: ChartConfig | null
  onClose: () => void
  onSaved: (outcome: SaveVisualizationOutcome) => void
}

interface PendingSaveProgress {
  targetKey: string
  savedQueryId?: string
  visualizationId?: string
  dashboardId?: string
  dashboardTitle?: string
}

export function SaveVisualizationDialog(props: SaveVisualizationDialogProps) {
  const busyRef = useRef(false)
  const { open, targetKey, onClose } = props

  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => {
        if (!nextOpen && !busyRef.current) {
          onClose()
        }
      }}
    >
      {open && targetKey ? (
        <SaveVisualizationDialogBody
          key={targetKey}
          {...props}
          targetKey={targetKey}
          busyRef={busyRef}
        />
      ) : null}
    </Dialog>
  )
}

function SaveVisualizationDialogBody({
  open,
  targetKey,
  initialTitle,
  initialChartType,
  description,
  existingSavedQueryId,
  savedQueryPayload,
  chartConfig,
  onClose,
  onSaved,
  busyRef,
}: Omit<SaveVisualizationDialogProps, 'targetKey'> & {
  targetKey: string
  busyRef: React.MutableRefObject<boolean>
}) {
  const queryClient = useQueryClient()
  const [title, setTitle] = useState(initialTitle)
  const [chartType, setChartType] = useState<SavedChartType>(initialChartType)
  const [dashboardMode, setDashboardMode] = useState<SaveDashboardMode>('none')
  const [selectedDashboardId, setSelectedDashboardId] = useState('')
  const [newDashboardTitle, setNewDashboardTitle] = useState('')
  const [newDashboardDescription, setNewDashboardDescription] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [hasCreatedDashboard, setHasCreatedDashboard] = useState(false)
  const inFlightRef = useRef(false)
  const pendingRef = useRef<PendingSaveProgress | null>({ targetKey })

  const dashboardsQuery = useQuery({
    queryKey: ['dashboards'],
    queryFn: ({ signal }) => api.dashboards(signal),
    enabled: open,
    retry: false,
  })

  const mutation = useMutation({
    mutationFn: async () => {
      if (!targetKey) throw new Error('No chart target selected.')
      const effectiveTitle = title.trim() || initialTitle.trim().slice(0, 80)
      if (!effectiveTitle) throw new Error('Enter a visualization title.')
      const initial = pendingRef.current
      let progress: PendingSaveProgress =
        initial && initial.targetKey === targetKey
          ? { ...initial }
          : { targetKey }
      pendingRef.current = progress

      if (dashboardMode === 'existing' && !selectedDashboardId) {
        throw new Error('Select a dashboard or choose Library only.')
      }
      if (dashboardMode === 'new' && !newDashboardTitle.trim() && !progress.dashboardId) {
        throw new Error('Enter a title for the new dashboard.')
      }

      let savedQueryId = existingSavedQueryId || progress.savedQueryId
      if (!savedQueryId) {
        if (!savedQueryPayload) throw new Error('Missing saved query payload.')
        const saved = await api.createSavedQuery({
          title: effectiveTitle,
          question: savedQueryPayload.question,
          sql_text: savedQueryPayload.sql_text,
          connection_id: savedQueryPayload.connection_id,
        })
        savedQueryId = saved.id
        progress = { ...progress, savedQueryId }
        pendingRef.current = progress
      }

      let visualizationId = progress.visualizationId
      if (!visualizationId) {
        const viz = await api.createVisualization({
          saved_query_id: savedQueryId,
          title: effectiveTitle,
          chart_type: chartType,
          ...(chartConfig && (chartConfig.x_key || chartConfig.y_key)
            ? { config: { x_key: chartConfig.x_key ?? null, y_key: chartConfig.y_key ?? null } }
            : {}),
        })
        visualizationId = viz.id
        progress = { ...progress, visualizationId }
        pendingRef.current = progress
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
          pendingRef.current = progress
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
        targetKey,
        mode: dashboardMode,
        dashboardId: attachedDashboardId,
        dashboardTitle: attachedDashboardTitle,
      } satisfies SaveVisualizationOutcome
    },
    onSuccess: outcome => {
      pendingRef.current = null
      inFlightRef.current = false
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
      onSaved(outcome)
    },
    onError: err => {
      const msg = err instanceof ApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Could not save visualization.'
      setFormError(msg)
      toast.error(msg)
    },
    onSettled: () => {
      inFlightRef.current = false
      busyRef.current = false
    },
  })

  function submit() {
    if (!targetKey || inFlightRef.current || mutation.isPending) return
    if (!title.trim()) {
      setFormError('Enter a visualization title.')
      return
    }
    if (dashboardMode === 'existing' && !selectedDashboardId) {
      setFormError('Select an existing dashboard or switch mode.')
      return
    }
    if (dashboardMode === 'new' && !newDashboardTitle.trim() && !hasCreatedDashboard) {
      setFormError('Enter a title for the new dashboard.')
      return
    }
    setFormError(null)
    inFlightRef.current = true
    busyRef.current = true
    mutation.mutate()
  }

  return (
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save visualization</DialogTitle>
          <DialogDescription>
            {description || 'Save this chart to your library, attach it to an existing dashboard, or create a new dashboard right away.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <Label htmlFor="viz-title">Title</Label>
            <Input
              id="viz-title"
              value={title}
              maxLength={120}
              onChange={event => {
                setTitle(event.target.value)
                setFormError(null)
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
                  disabled={mutation.isPending}
                  onClick={() => {
                    setDashboardMode(mode)
                    setFormError(null)
                    setHasCreatedDashboard(false)
                    if (pendingRef.current) {
                      const { targetKey: tk, savedQueryId, visualizationId } = pendingRef.current
                      pendingRef.current = { targetKey: tk, savedQueryId, visualizationId }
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
                        setFormError(null)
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
                      setFormError(null)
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

          {formError && (
            <p role="alert" className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {formError}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => {
              pendingRef.current = null
              inFlightRef.current = false
              onClose()
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={
              !targetKey ||
              !title.trim() ||
              mutation.isPending ||
              (dashboardMode === 'existing' && (dashboardsQuery.isPending || !selectedDashboardId)) ||
              (dashboardMode === 'new' && !newDashboardTitle.trim() && !hasCreatedDashboard)
            }
            onClick={submit}
          >
            {mutation.isPending
              ? 'Saving…'
              : dashboardMode === 'none'
                ? 'Save visualization'
                : dashboardMode === 'existing'
                  ? 'Save & add to dashboard'
                  : 'Create & save chart'}
          </Button>
        </DialogFooter>
      </DialogContent>
  )
}
