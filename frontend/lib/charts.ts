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

const RATE_INTENT = /\b(rate|ratio|pct|percent|percentage|proportion|share|margin)\b/i
const AVG_INTENT = /\b(avg|average|mean|median)\b/i
const CURRENCY_INTENT = /\b(revenue|sales|amount|spend|spending|cost|price|profit|value|usd|dollars?|eur|euros?|gbp|pounds?|inr|rupees?)\b/i
const DURATION_INTENT = /\b(duration|length|time|longest|shortest|seconds?|minutes?|milliseconds?|ms)\b/i
const COUNT_INTENT = /\b(how many|number of|count of|total count)\b/i
const RATE_COL = /(^|_)(rate|ratio|pct|percent|percentage|proportion|share|margin)($|_)/i
const PERCENT_COL = /(^|_)(pct|percent|percentage)($|_)|\(%|\b%\b/i
const AVG_COL = /(^|_)(avg|average|mean|median)($|_)/i
const COUNT_COL = /(^|_)(count|cnt|num|number)($|_)|^count\(/i
const CURRENCY_COL = /(^|_|\()(usd|dollars?|eur|euros?|gbp|pounds?|inr|rupees?)($|_|\))/i
const DURATION_COL = /(^|_)(milliseconds|duration_ms|length_ms|elapsed_ms|time_ms|ms|seconds|secs|duration_s|duration_sec|duration_seconds|elapsed_s|minutes|mins|duration_min|duration_minutes)$/i
const BRACKET_SUFFIX = /\[[^\]]*\]/g
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])/g
const TOKEN_SYNONYMS: Record<string, string> = {
  pct: 'percent',
  percentage: 'percent',
  avg: 'average',
  cnt: 'count',
  num: 'count',
  qty: 'quantity',
  rev: 'revenue',
  amt: 'amount',
}
const INTENT_STOPWORDS = new Set([
  'what', 'is', 'are', 'the', 'a', 'an', 'by', 'in', 'for', 'of', 'to', 'from', 'with',
  'each', 'per', 'and', 'or', 'show', 'me', 'list', 'get', 'find', 'give', 'tell', 'top',
  'bottom', 'most', 'least', 'highest', 'lowest', 'largest', 'smallest', 'best', 'worst',
  'total', 'sum', 'overall', 'all', 'refinements', 'based',
])

function tokenizeMetricText(text: string): Set<string> {
  const normalized = text.replace(CAMEL_BOUNDARY, '_').toLowerCase()
  const tokens = new Set<string>()
  for (const raw of normalized.match(/[a-z0-9]+/g) ?? []) {
    let tok = TOKEN_SYNONYMS[raw] ?? raw
    if (tok.length <= 1 || INTENT_STOPWORDS.has(tok)) continue
    if (tok.length > 4 && tok.endsWith('s') && !tok.endsWith('ss')) tok = tok.slice(0, -1)
    tokens.add(tok)
  }
  return tokens
}

function choosePrimaryMeasureIndex(
  result: QueryRows,
  candidateIndices: number[],
  question: string,
): number {
  if (candidateIndices.length === 1) return candidateIndices[0]
  const baseText = question.replace(BRACKET_SUFFIX, ' ').trim()
  const refText = (question.match(BRACKET_SUFFIX) ?? []).join(' ')
  const baseTokens = tokenizeMetricText(baseText)
  const refTokens = tokenizeMetricText(refText)
  const wantsRate = RATE_INTENT.test(baseText)
  const wantsAvg = AVG_INTENT.test(baseText)
  const wantsCurrency = CURRENCY_INTENT.test(baseText)
  const wantsDuration = DURATION_INTENT.test(baseText)
  const wantsCount = COUNT_INTENT.test(baseText)

  let bestIndex = candidateIndices[0]
  let bestScore = -1
  let bestHasUnit = -1
  let bestAdditive = -1

  for (const idx of candidateIndices) {
    const col = result.columns[idx] ?? ''
    const colNorm = col.replace(CAMEL_BOUNDARY, '_').replace(/[-\s]+/g, '_')
    const colTokens = tokenizeMetricText(col)
    const isPercent = PERCENT_COL.test(col)
    const isRate = isPercent || RATE_COL.test(colNorm)
    const isAvg = AVG_COL.test(colNorm)
    const isCurrency = CURRENCY_COL.test(col)
    const isDuration = DURATION_COL.test(col)
    const isCount = COUNT_COL.test(colNorm)

    let score = 0
    if (wantsRate && isRate) score += 12
    else if (wantsAvg && isAvg) score += 10
    else if (wantsDuration && isDuration) score += 10
    else if (wantsCurrency && isCurrency && !wantsRate) score += 8
    else if (wantsCount && isCount && !wantsRate && !wantsAvg && !wantsDuration && !wantsCurrency) score += 6

    for (const tok of colTokens) {
      if (baseTokens.has(tok)) score += 2
      if (refTokens.has(tok)) score += 0.5
    }

    const hasUnit = isPercent || isCurrency || isDuration ? 1 : 0
    const additive = isNonAdditiveColumn(col) ? 0 : 1
    if (
      score > bestScore ||
      (score === bestScore && hasUnit > bestHasUnit) ||
      (score === bestScore && hasUnit === bestHasUnit && additive > bestAdditive)
    ) {
      bestIndex = idx
      bestScore = score
      bestHasUnit = hasUnit
      bestAdditive = additive
    }
  }
  return bestIndex
}

export function resolveChartAxes(
  result: QueryRows,
  recommendation?: ChartRecommendation | null,
  question = '',
): { xIndex: number; yIndex: number; xName: string; yName: string } {
  const cols = result.columns
  const recX = recommendation?.x_key ? cols.indexOf(recommendation.x_key) : -1
  const recY = recommendation?.y_key ? cols.indexOf(recommendation.y_key) : -1
  if (recX >= 0 && recY >= 0 && recX !== recY) {
    return { xIndex: recX, yIndex: recY, xName: cols[recX], yName: cols[recY] }
  }
  if (cols.length >= 2) {
    const sample = result.rows.slice(0, 200)
    const numericIndices: number[] = []
    const labelIndices: number[] = []
    cols.forEach((col, idx) => {
      const nonNull = sample.map(row => row[idx]).filter(value => value != null)
      const isNum = nonNull.length > 0 && nonNull.every(isNumber)
      const isTemp = nonNull.length > 0 && nonNull.every(val => isTemporal(val, col))
      if (isNum && !isIdentifierColumn(col) && !isYearColumn(col)) {
        numericIndices.push(idx)
      } else if (isTemp || (nonNull.length > 0 && nonNull.every(val => typeof val === 'string') && !isIdentifierColumn(col))) {
        labelIndices.push(idx)
      }
    })
    if (labelIndices.length > 0 && numericIndices.length > 0) {
      const xIndex = recX >= 0 && labelIndices.includes(recX) ? recX : labelIndices[0]
      const yIndex =
        recY >= 0 && numericIndices.includes(recY) && recY !== xIndex
          ? recY
          : choosePrimaryMeasureIndex(result, numericIndices.filter(idx => idx !== xIndex), question)
      return { xIndex, yIndex, xName: cols[xIndex], yName: cols[yIndex] }
    }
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

  const { xIndex, yIndex, xName, yName } = resolveChartAxes(result, recommendation, question)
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
