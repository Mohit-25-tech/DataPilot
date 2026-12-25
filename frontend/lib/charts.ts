import { isIdentifierColumn, isNonAdditiveColumn, isYearColumn } from './formatters'
import type { ChartRecommendation, QueryRows, RecommendedChartType } from './types'

export type ChartKind = RecommendedChartType

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isTemporal = (value: unknown, colName = ''): boolean => {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return (
      /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?(?:[T ].*)?$/.test(trimmed) ||
      /^\d{4}-Q[1-4]$/i.test(trimmed)
    )
  }
  return isNumber(value) && isYearColumn(colName) && Number.isInteger(value) && value >= 1900 && value <= 2100
}

function hasDuplicateLabels(rows: QueryRows['rows'], colIndex: number): boolean {
  const seen = new Set<string>()
  for (const row of rows) {
    const val = row[colIndex]
    if (val == null) continue
    const key = String(val)
    if (seen.has(key)) return true
    seen.add(key)
  }
  return false
}

export function resolveChartAxes(
  result: QueryRows,
  recommendation?: ChartRecommendation | null,
): { xIndex: number; yIndex: number; xName: string; yName: string } {
  const cols = result.columns
  const recX = recommendation?.x_key ? cols.indexOf(recommendation.x_key) : -1
  const recY = recommendation?.y_key ? cols.indexOf(recommendation.y_key) : -1
  if (recX >= 0 && recY >= 0 && recX !== recY) {
    return { xIndex: recX, yIndex: recY, xName: cols[recX], yName: cols[recY] }
  }
  if (cols.length >= 2) {
    return { xIndex: 0, yIndex: 1, xName: cols[0], yName: cols[1] }
  }
  return { xIndex: 0, yIndex: 0, xName: cols[0] || 'Category', yName: cols[0] || 'Value' }
}

export function compatibleCharts(
  result: QueryRows,
  question = '',
  recommendation?: ChartRecommendation | null,
): ChartKind[] {
  const { columns, rows, truncated } = result
  if (!rows.length || !columns.length) return ['table']

  if (rows.length === 1 && columns.length === 1) {
    const val = rows[0][0]
    return isNumber(val) ? ['kpi', 'table'] : ['table']
  }

  // Single-row multi-metric aggregate (e.g. invoice count + total revenue) -> KPI cards, never scatter/line
  if (rows.length === 1 && columns.length >= 2) {
    const allNumericMeasures = columns.every(
      (col, idx) =>
        !isIdentifierColumn(col) &&
        !isYearColumn(col) &&
        (rows[0][idx] == null || isNumber(rows[0][idx])),
    )
    const hasAtLeastOneNumber = columns.some((_, idx) => isNumber(rows[0][idx]))
    if (allNumericMeasures && hasAtLeastOneNumber) return ['kpi', 'table']
    return ['table']
  }

  if (columns.length < 2) return ['table']

  const { xIndex, yIndex, xName, yName } = resolveChartAxes(result, recommendation)
  const first = rows.map(row => row[xIndex]).filter(value => value != null)
  const second = rows.map(row => row[yIndex]).filter(value => value != null)
  if (!first.length || !second.length) return ['table']

  // Never plot identifier columns as numeric measures
  if (isIdentifierColumn(yName) || !second.every(isNumber)) return ['table']

  const duplicateX = hasDuplicateLabels(rows, xIndex)

  if (first.every(val => isTemporal(val, xName))) {
    if (duplicateX || rows.length < 2) return ['table']
    return ['line', 'bar', 'table']
  }

  if (first.every(isNumber) && !isIdentifierColumn(xName) && !isYearColumn(xName)) {
    return rows.length >= 2 ? ['scatter', 'line', 'table'] : ['table']
  }

  if (first.every(value => typeof value === 'string' || isNumber(value))) {
    if (duplicateX) return ['table']

    const backendAllowsPie =
      !recommendation?.compatible_types?.length ||
      recommendation.compatible_types.includes('pie')

    const pieAllowed =
      backendAllowsPie &&
      !truncated &&
      !isNonAdditiveColumn(yName) &&
      rows.length >= 2 &&
      rows.length <= 8 &&
      second.every(value => isNumber(value) && value >= 0) &&
      second.some(value => isNumber(value) && value > 0)

    const ranked =
      recommendation?.type === 'horizontal_bar' ||
      /top|most|highest|lowest|longest|shortest|rank|largest|smallest/i.test(question)

    const isShare = /share|distribution|breakdown|proportion|percentage|split/i.test(question)

    let ordered: ChartKind[]
    if (pieAllowed && (isShare || recommendation?.type === 'pie')) {
      ordered = ['pie', 'bar', 'horizontal_bar', 'table']
    } else if (recommendation?.type === 'table') {
      ordered = ['table', 'horizontal_bar', 'bar']
    } else if (ranked && rows.length >= 3) {
      ordered = ['horizontal_bar', 'bar', ...(pieAllowed ? (['pie'] as ChartKind[]) : []), 'table']
    } else {
      ordered = ['bar', ...(pieAllowed ? (['pie'] as ChartKind[]) : []), 'horizontal_bar', 'table']
    }

    // Deduplicate while preserving order
    return Array.from(new Set(ordered))
  }

  return ['table']
}

export function selectChartSubset<T extends { value: number }>(
  items: T[],
  { isCategoricalBar, limit, showAll }: { isCategoricalBar: boolean; limit: number; showAll: boolean },
): T[] {
  if (!isCategoricalBar || showAll || items.length <= limit) return items
  // Rank a shallow copy by descending value so leading categories stay visible.
  return [...items].sort((a, b) => b.value - a.value).slice(0, limit)
}

function safeCell(value: unknown) {
  const text = value == null ? '' : String(value)
  const escaped = typeof value === 'string' && /^\s*[=+@\-]/.test(text) ? `'${text}` : text
  return `"${escaped.replaceAll('"', '""')}"`
}

export function toCsv(result: QueryRows) {
  return [result.columns.map(safeCell), ...result.rows.map(row => row.map(safeCell))]
    .map(row => row.join(','))
    .join('\r\n')
}
