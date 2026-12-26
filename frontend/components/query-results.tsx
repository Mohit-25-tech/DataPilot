'use client'

import { useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Download, Table2 } from 'lucide-react'
import { ChartTooltip } from '@/components/shared/chart-tooltip'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { StatusBadge } from '@/components/shared/status-badge'
import { Button } from '@/components/ui/button'
import { CHART_GRID_STROKE, CHART_SERIES_VARS, CHART_TICK_STYLE } from '@/lib/chart-theme'
import { compatibleCharts, resolveChartAxes, selectChartSubset, toCsv, type ChartKind } from '@/lib/charts'
import {
  chartKindLabel,
  formatCellValue,
  formatChartTick,
  humanizeColumnLabel,
  isIdentifierColumn,
  isYearColumn,
} from '@/lib/formatters'
import type { AgentResponse, ChartRecommendation, QueryRows } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'

export function SqlBlock({ sql, dialect }: { sql: string; dialect?: string }) {
  return <SqlCodeBlock sql={sql} label="Validated SQL" dialect={dialect} validated showLineNumbers allowExpand />
}

export function ResultsTable({ result }: { result: QueryRows }) {
  const [page, setPage] = useState(0)
  const pageSize = 25
  const start = page * pageSize

  const numericColumns = useMemo(
    () =>
      result.columns.map((col, colIndex) => {
        if (isIdentifierColumn(col) || isYearColumn(col)) return false
        const nonNull = result.rows.map(row => row[colIndex]).filter(value => value != null)
        return nonNull.length > 0 && nonNull.every(value => typeof value === 'number')
      }),
    [result],
  )

  return (
    <>
      <div className="max-h-[420px] overflow-auto scrollbar-thin">
        <table className="data-table">
          <thead>
            <tr>
              {result.columns.map((column, index) => (
                <th
                  key={`${column}-${index}`}
                  scope="col"
                  title={column}
                  className={cn(numericColumns[index] && 'text-right')}
                >
                  {humanizeColumnLabel(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.slice(start, start + pageSize).map((row, rowIndex) => (
              <tr key={start + rowIndex}>
                {row.map((value, cellIndex) => {
                  const colName = result.columns[cellIndex] || ''
                  return (
                    <td
                      key={cellIndex}
                      title={value == null ? 'NULL' : String(value)}
                      className={cn(
                        'text-[13px]',
                        numericColumns[cellIndex] && 'text-right font-mono tabular-nums',
                      )}
                    >
                      {value == null ? (
                        <span className="italic text-muted-foreground">NULL</span>
                      ) : (
                        formatCellValue(value, colName)
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.rows.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Showing {start + 1}–{Math.min(start + pageSize, result.rows.length)} of {result.rows.length} returned rows
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={!page} onClick={() => setPage(p => p - 1)}>
              Previous
            </Button>
            <Button variant="outline" size="sm" disabled={start + pageSize >= result.rows.length} onClick={() => setPage(p => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </>
  )
}

const HIGH_CARDINALITY_THRESHOLD = 20

export function ResultChart({
  kind,
  result,
  recommendation,
  question,
}: {
  kind: ChartKind
  result: QueryRows
  recommendation?: ChartRecommendation | null
  question?: string
}) {
  const [showAllCategories, setShowAllCategories] = useState(false)
  const { xIndex, yIndex, xName, yName } = useMemo(
    () => resolveChartAxes(result, recommendation, question),
    [result, recommendation, question],
  )

  const allData = useMemo(() => {
    const mapped = result.rows
      .filter(row => row[xIndex] != null && row[yIndex] != null)
      .map(row => ({
        rawLabel: String(row[xIndex]),
        label: kind === 'line' ? formatChartTick(String(row[xIndex])) : String(row[xIndex]),
        x: Number(row[xIndex]),
        value: Number(row[yIndex]),
      }))
      .filter(row => Number.isFinite(row.value))

    if (kind === 'line') {
      return [...mapped].sort((a, b) => a.rawLabel.localeCompare(b.rawLabel))
    }
    return mapped
  }, [kind, result.rows, xIndex, yIndex])

  const isCategoricalBar = kind === 'bar' || kind === 'horizontal_bar'
  const isHighCardinality = isCategoricalBar && allData.length > HIGH_CARDINALITY_THRESHOLD
  // For limited categorical comparisons, rank a copy by descending value so leading
  // categories (e.g. USA when SQL returns alphabetical rows) are never dropped.
  // Underlying result rows, Table view, and CSV export remain untouched.
  const data = useMemo(
    () =>
      selectChartSubset(allData, {
        isCategoricalBar,
        limit: HIGH_CARDINALITY_THRESHOLD,
        showAll: showAllCategories,
      }),
    [allData, isCategoricalBar, showAllCategories],
  )

  const yLabel = humanizeColumnLabel(yName)
  const xLabel = humanizeColumnLabel(xName)
  const valueFormatter = (val: number | string) =>
    typeof val === 'number' ? formatCellValue(val, yName) : String(val)

  if (kind === 'kpi') {
    if (result.rows.length === 1 && result.columns.length >= 2) {
      const kpiColumns = result.columns
        .map((col, idx) => ({ col, val: result.rows[0]?.[idx] }))
        .filter(item => !isIdentifierColumn(item.col) && !isYearColumn(item.col))
        .slice(0, 4)
      return (
        <div
          className={cn(
            'grid gap-px bg-border',
            kpiColumns.length === 2
              ? 'sm:grid-cols-2'
              : kpiColumns.length >= 3
                ? 'sm:grid-cols-2 lg:grid-cols-3'
                : 'grid-cols-1',
          )}
          role="region"
          aria-label="Summary KPIs"
        >
          {kpiColumns.map(item => (
            <div key={item.col} className="flex min-h-[140px] flex-col items-center justify-center bg-card px-6 py-7 text-center">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground" title={item.col}>
                {humanizeColumnLabel(item.col)}
              </div>
              <div className="mt-2 font-mono text-3xl font-semibold tracking-tight text-foreground tabular-nums sm:text-4xl">
                {item.val == null ? 'NULL' : formatCellValue(item.val, item.col)}
              </div>
            </div>
          ))}
        </div>
      )
    }
    const raw = result.rows[0]?.[0]
    const col = result.columns[0] || ''
    return (
      <div className="flex min-h-[168px] flex-col items-center justify-center px-6 py-8 text-center">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground" title={col}>
          {humanizeColumnLabel(col)}
        </div>
        <div className="mt-2 font-mono text-4xl font-semibold tracking-tight text-foreground tabular-nums sm:text-5xl">
          {raw == null ? 'NULL' : formatCellValue(raw, col)}
        </div>
      </div>
    )
  }

  if (!data.length) {
    return <div className="px-6 py-12 text-center text-xs text-muted-foreground">No chartable values were returned.</div>
  }

  const cardinalityNotice = isHighCardinality ? (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-4 py-2 text-[11px] text-muted-foreground">
      <span>
        {showAllCategories
          ? `Showing all ${formatNumber(allData.length)} returned categories.`
          : `Showing top ${HIGH_CARDINALITY_THRESHOLD} of ${formatNumber(allData.length)} returned categories by value for chart readability. Switch to Table or export CSV for all rows.`}
      </span>
      <button
        type="button"
        onClick={() => setShowAllCategories(value => !value)}
        className="shrink-0 font-medium text-primary hover:underline"
      >
        {showAllCategories ? `Show top ${HIGH_CARDINALITY_THRESHOLD}` : `Show all ${formatNumber(allData.length)}`}
      </button>
    </div>
  ) : null

  if (kind === 'pie') {
    const total = data.reduce((sum, item) => sum + Math.max(0, item.value), 0)
    return (
      <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] sm:items-center" role="img" aria-label="Pie chart of query results">
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Tooltip content={<ChartTooltip valueFormatter={valueFormatter} />} />
              <Pie
                data={data}
                dataKey="value"
                nameKey="rawLabel"
                innerRadius={56}
                outerRadius={96}
                paddingAngle={2}
                stroke="var(--card)"
                strokeWidth={2}
                isAnimationActive={false}
              >
                {data.map((_, index) => (
                  <Cell key={index} fill={CHART_SERIES_VARS[index % CHART_SERIES_VARS.length]} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="space-y-1.5 text-xs">
          {data.map((entry, index) => {
            const pct = total > 0 ? ((entry.value / total) * 100).toFixed(1) : '0.0'
            return (
              <li key={`${entry.rawLabel}-${index}`} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                    style={{ backgroundColor: CHART_SERIES_VARS[index % CHART_SERIES_VARS.length] }}
                  />
                  <span className="truncate text-foreground" title={entry.rawLabel}>{entry.rawLabel}</span>
                </span>
                <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                  {formatCellValue(entry.value, yName)} ({pct}%)
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  if (kind === 'horizontal_bar') {
    const innerHeight = Math.max(240, data.length * 32 + 56)
    const maxContainerHeight = showAllCategories ? 520 : 480
    return (
      <div>
        {cardinalityNotice}
        <div
          className="w-full overflow-y-auto scrollbar-thin"
          style={{ maxHeight: maxContainerHeight }}
        >
          <div className="w-full p-4" style={{ height: innerHeight }} role="img" aria-label="Horizontal bar chart of query results">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 4, right: 20, bottom: 4, left: 8 }}>
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  tick={CHART_TICK_STYLE}
                  tickFormatter={formatChartTick}
                  axisLine={{ stroke: CHART_GRID_STROKE }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="rawLabel"
                  width={136}
                  tick={CHART_TICK_STYLE}
                  tickFormatter={val => formatChartTick(String(val))}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'color-mix(in srgb, var(--surface-2) 60%, transparent)' }}
                  content={<ChartTooltip valueFormatter={valueFormatter} />}
                />
                <Bar
                  dataKey="value"
                  name={yLabel}
                  fill={CHART_SERIES_VARS[0]}
                  radius={[0, 4, 4, 0]}
                  maxBarSize={26}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="border-t border-border/60 px-4 py-1.5 text-right text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          {xLabel} vs {yLabel}
        </div>
      </div>
    )
  }

  return (
    <div>
      {cardinalityNotice}
      <div className="h-[290px] w-full p-4" role="img" aria-label={`${kind} chart of query results`}>
        <ResponsiveContainer width="100%" height="100%">
          {kind === 'line' ? (
            <LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
              <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={CHART_TICK_STYLE}
                axisLine={{ stroke: CHART_GRID_STROKE }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={CHART_TICK_STYLE}
                tickFormatter={formatChartTick}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <Tooltip content={<ChartTooltip valueFormatter={valueFormatter} />} />
              <Line
                type="monotone"
                dataKey="value"
                name={yLabel}
                stroke={CHART_SERIES_VARS[0]}
                strokeWidth={2}
                dot={data.length <= 24 ? { r: 2.5, fill: CHART_SERIES_VARS[0], strokeWidth: 0 } : false}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
              />
            </LineChart>
          ) : kind === 'scatter' ? (
            <ScatterChart margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
              <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" />
              <XAxis
                dataKey="x"
                type="number"
                name={xLabel}
                tick={CHART_TICK_STYLE}
                tickFormatter={formatChartTick}
                axisLine={{ stroke: CHART_GRID_STROKE }}
                tickLine={false}
              />
              <YAxis
                dataKey="value"
                type="number"
                name={yLabel}
                tick={CHART_TICK_STYLE}
                tickFormatter={formatChartTick}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: 'var(--border-strong)' }}
                content={<ChartTooltip valueFormatter={valueFormatter} />}
              />
              <Scatter name={yLabel} data={data} fill={CHART_SERIES_VARS[0]} isAnimationActive={false} />
            </ScatterChart>
          ) : (
            <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="rawLabel"
                tick={CHART_TICK_STYLE}
                tickFormatter={val => formatChartTick(String(val))}
                axisLine={{ stroke: CHART_GRID_STROKE }}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={CHART_TICK_STYLE}
                tickFormatter={formatChartTick}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <Tooltip
                cursor={{ fill: 'color-mix(in srgb, var(--surface-2) 60%, transparent)' }}
                content={<ChartTooltip valueFormatter={valueFormatter} />}
              />
              <Bar
                dataKey="value"
                name={yLabel}
                fill={CHART_SERIES_VARS[0]}
                radius={[4, 4, 0, 0]}
                maxBarSize={56}
                isAnimationActive={false}
              />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <div className="border-t border-border/60 px-4 py-1.5 text-right text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {xLabel} vs {yLabel}
      </div>
    </div>
  )
}

export function QueryResults({
  response,
  preferredChart,
  forcedChart,
}: {
  response: AgentResponse
  preferredChart?: 'auto' | ChartKind | null
  forcedChart?: ChartKind | null
}) {
  const result = response.result
  const recommendation = response.analysis?.recommended_chart
  const resolvedQuestion = response.context?.resolved_question || response.question
  const choices = useMemo(
    () => (result ? compatibleCharts(result, resolvedQuestion, recommendation) : (['table'] as ChartKind[])),
    [result, resolvedQuestion, recommendation],
  )
  const defaultChoice = useMemo(() => {
    if (forcedChart && choices.includes(forcedChart)) {
      return forcedChart
    }
    if (preferredChart && preferredChart !== 'auto' && choices.includes(preferredChart)) {
      return preferredChart
    }
    return choices[0]
  }, [choices, forcedChart, preferredChart])

  const [choice, setChoice] = useState<ChartKind | null>(null)
  const selected = choice && choices.includes(choice) ? choice : defaultChoice

  if (!result) return null

  function download() {
    if (!result) return
    const blob = new Blob([toCsv(result)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'datapilot-results.csv'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section
      className="overflow-hidden rounded-lg border border-border bg-card"
      aria-label="Query results"
      data-request-id={response.request_id}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <Table2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-foreground">Results</h3>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {formatNumber(result.returned_row_count)} row{result.returned_row_count === 1 ? '' : 's'} · {result.columns.length} col{result.columns.length === 1 ? '' : 's'}
            </span>
            {result.truncated && <StatusBadge status="warning" label="Truncated" showIcon={false} />}
          </div>
        </div>

        {result.rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-md border border-border bg-surface-2 p-0.5"
              role="group"
              aria-label="Visualization type"
            >
              {choices.map(kind => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setChoice(kind)}
                  aria-pressed={selected === kind}
                  className={cn(
                    'rounded-sm px-2.5 py-1 text-[11px] font-medium transition-colors',
                    selected === kind
                      ? 'bg-card text-foreground shadow-[var(--shadow)]'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {chartKindLabel(kind)}
                </button>
              ))}
            </div>
            <Button size="sm" variant="outline" onClick={download} aria-label="Export results as CSV">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">CSV</span>
            </Button>
          </div>
        )}
      </div>

      {!result.rows.length ? (
        <div className="px-6 py-12 text-center text-xs text-muted-foreground">No matching rows were returned by this query.</div>
      ) : selected === 'table' ? (
        <ResultsTable result={result} />
      ) : (
        <ResultChart kind={selected} result={result} recommendation={recommendation} question={resolvedQuestion} />
      )}

      {result.truncated && (
        <p className="border-t border-border bg-warning/10 px-4 py-2 text-[11px] text-warning">
          Backend row limit reached. Charts and CSV exports include only the returned rows.
        </p>
      )}
    </section>
  )
}
