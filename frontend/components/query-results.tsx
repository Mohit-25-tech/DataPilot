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
import { compatibleCharts, toCsv, type ChartKind } from '@/lib/charts'
import type { AgentResponse, QueryRows } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'

export function SqlBlock({ sql, dialect }: { sql: string; dialect?: string }) {
  return <SqlCodeBlock sql={sql} label="Validated SQL" dialect={dialect} validated showLineNumbers />
}

export function ResultsTable({ result }: { result: QueryRows }) {
  const [page, setPage] = useState(0)
  const pageSize = 25
  const start = page * pageSize

  const numericColumns = useMemo(
    () =>
      result.columns.map((_col, colIndex) => {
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
                <th key={`${column}-${index}`} scope="col" className={cn(numericColumns[index] && 'text-right')}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.slice(start, start + pageSize).map((row, rowIndex) => (
              <tr key={start + rowIndex}>
                {row.map((value, cellIndex) => (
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
                    ) : typeof value === 'number' ? (
                      formatNumber(value, Number.isInteger(value) ? 0 : 2)
                    ) : (
                      String(value)
                    )}
                  </td>
                ))}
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

export function ResultChart({ kind, result }: { kind: ChartKind; result: QueryRows }) {
  const data = result.rows
    .filter(row => row[0] != null && row[1] != null)
    .map(row => ({ label: String(row[0]), x: Number(row[0]), value: Number(row[1]) }))
    .filter(row => Number.isFinite(row.value))

  if (kind === 'kpi') {
    const raw = result.rows[0]?.[0]
    return (
      <div className="flex min-h-[180px] flex-col items-center justify-center px-6 py-8 text-center">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {result.columns[0]}
        </div>
        <div className="mt-2 font-mono text-4xl font-semibold tracking-tight text-foreground tabular-nums sm:text-5xl">
          {raw == null ? 'NULL' : typeof raw === 'number' ? formatNumber(raw, Number.isInteger(raw) ? 0 : 2) : String(raw)}
        </div>
      </div>
    )
  }

  if (!data.length) {
    return <div className="px-6 py-12 text-center text-xs text-muted-foreground">No chartable values were returned.</div>
  }

  return (
    <div className="h-[290px] w-full p-4" role="img" aria-label={`${kind} chart of query results`}>
      <ResponsiveContainer width="100%" height="100%">
        {kind === 'line' ? (
          <LineChart data={data}>
            <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={CHART_TICK_STYLE} axisLine={{ stroke: CHART_GRID_STROKE }} tickLine={false} />
            <YAxis tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
            <Tooltip content={<ChartTooltip />} />
            <Line
              type="monotone"
              dataKey="value"
              name={result.columns[1] || 'Value'}
              stroke={CHART_SERIES_VARS[0]}
              strokeWidth={2}
              dot={{ r: 2.5, fill: CHART_SERIES_VARS[0], strokeWidth: 0 }}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </LineChart>
        ) : kind === 'pie' ? (
          <PieChart>
            <Tooltip content={<ChartTooltip />} />
            <Pie
              data={data}
              dataKey="value"
              nameKey="label"
              innerRadius={62}
              outerRadius={102}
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
        ) : kind === 'scatter' ? (
          <ScatterChart>
            <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" />
            <XAxis dataKey="x" type="number" name={result.columns[0]} tick={CHART_TICK_STYLE} axisLine={{ stroke: CHART_GRID_STROKE }} tickLine={false} />
            <YAxis dataKey="value" type="number" name={result.columns[1]} tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ strokeDasharray: '3 3', stroke: 'var(--border-strong)' }} content={<ChartTooltip />} />
            <Scatter name={result.columns[1] || 'Value'} data={data} fill={CHART_SERIES_VARS[0]} isAnimationActive={false} />
          </ScatterChart>
        ) : (
          <BarChart data={data}>
            <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={CHART_TICK_STYLE} axisLine={{ stroke: CHART_GRID_STROKE }} tickLine={false} />
            <YAxis tick={CHART_TICK_STYLE} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: 'color-mix(in srgb, var(--surface-2) 60%, transparent)' }} content={<ChartTooltip />} />
            <Bar
              dataKey="value"
              name={result.columns[1] || 'Value'}
              fill={CHART_SERIES_VARS[0]}
              radius={[4, 4, 0, 0]}
              isAnimationActive={false}
            />
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  )
}

export function QueryResults({ response }: { response: AgentResponse }) {
  const result = response.result
  const choices = useMemo(() => (result ? compatibleCharts(result, response.question) : (['table'] as ChartKind[])), [result, response.question])
  const [choice, setChoice] = useState<ChartKind | null>(null)
  const selected = choice && choices.includes(choice) ? choice : choices[0]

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
    <section className="overflow-hidden rounded-lg border border-border bg-card" aria-label="Query results">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <Table2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-foreground">Results</h3>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {formatNumber(result.returned_row_count)} rows · {result.columns.length} cols
            </span>
            {result.truncated && <StatusBadge status="warning" label="Truncated" showIcon={false} />}
          </div>
        </div>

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
                  'rounded-sm px-2.5 py-1 text-[11px] font-medium capitalize transition-colors',
                  selected === kind
                    ? 'bg-card text-foreground shadow-[var(--shadow)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {kind}
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" onClick={download} aria-label="Export results as CSV">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">CSV</span>
          </Button>
        </div>
      </div>

      {!result.rows.length ? (
        <div className="px-6 py-12 text-center text-xs text-muted-foreground">No rows matched this query.</div>
      ) : selected === 'table' ? (
        <ResultsTable result={result} />
      ) : (
        <ResultChart kind={selected} result={result} />
      )}

      {result.truncated && (
        <p className="border-t border-border bg-warning/10 px-4 py-2 text-[11px] text-warning">
          Backend row limit reached. Charts and CSV exports include only the returned rows.
        </p>
      )}
    </section>
  )
}
