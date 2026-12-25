/** Human-readable display formatters that never mutate underlying raw query data. */

const AGG_WRAPPER = /^(count|sum|avg|min|max)\s*\(\s*(?:distinct\s+)?([^)]*)\s*\)$/i
const CAMEL_BOUNDARY = /(?<=[a-z0-9])(?=[A-Z])/g
const ID_PATTERN = /(^|_)(id|uuid|guid|zip|zipcode|postal_?code|phone|fax|sku|isbn|ssn)($|_)|[a-z](id|uuid|guid)$/i
const YEAR_NAME = /(^|_)(year|yr|fiscal_?year|calendar_?year)($|_)/i
const NON_ADDITIVE = /(^|_)(avg|average|mean|median|rate|ratio|pct|percent|percentage|share|proportion|margin|index|score|min|max|std|stddev|variance|unit_?price|price|rank|percentile)($|_)|^avg\(|^min\(|^max\(/i
const PERCENT_NAME = /(^|_)(pct|percent|percentage)($|_)|\(%|\b%\b/i
const DURATION_MS = /(^|_)(milliseconds|duration_ms|length_ms|elapsed_ms|time_ms|ms)$|milliseconds$/i
const DURATION_SEC = /(^|_)(seconds|secs|duration_s|duration_sec|duration_seconds|elapsed_s)$/i
const DURATION_MIN = /(^|_)(minutes|mins|duration_min|duration_minutes)$/i

const CURRENCY_MAP: Array<{ pattern: RegExp; code: string; symbol: string }> = [
  { pattern: /(^|_|\()(usd|dollars?)($|_|\))/i, code: 'USD', symbol: '$' },
  { pattern: /(^|_|\()(eur|euros?)($|_|\))/i, code: 'EUR', symbol: '€' },
  { pattern: /(^|_|\()(gbp|pounds?)($|_|\))/i, code: 'GBP', symbol: '£' },
  { pattern: /(^|_|\()(inr|rupees?)($|_|\))/i, code: 'INR', symbol: '₹' },
]

const ISO_YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
const ISO_DATE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export function isIdentifierColumn(columnName: string): boolean {
  return ID_PATTERN.test(columnName) && !YEAR_NAME.test(columnName)
}

export function isNonAdditiveColumn(columnName: string): boolean {
  const normalized = columnName.replace(CAMEL_BOUNDARY, '_').replace(/[-\s]+/g, '_')
  return NON_ADDITIVE.test(columnName) || NON_ADDITIVE.test(normalized)
}

export function isYearColumn(columnName: string): boolean {
  return YEAR_NAME.test(columnName)
}

export function humanizeColumnLabel(columnName: string): string {
  const raw = columnName.trim()
  const agg = AGG_WRAPPER.exec(raw)
  if (agg) {
    const fn = agg[1].toLowerCase()
    const inner = agg[2].trim()
    if (fn === 'count' && (inner === '*' || inner === '1' || inner === '')) return 'Count'
    const prefix: Record<string, string> = {
      count: 'Count of',
      sum: 'Total',
      avg: 'Average',
      min: 'Minimum',
      max: 'Maximum',
    }
    return `${prefix[fn]} ${humanizeColumnLabel(inner || 'value')}`
  }
  const spaced = raw
    .replace(/[_-]+/g, ' ')
    .replace(CAMEL_BOUNDARY, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!spaced) return raw || 'Value'
  return spaced[0].toUpperCase() + spaced.slice(1)
}

export function formatDurationSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(totalSeconds)
  }
  const whole = Math.round(totalSeconds)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const seconds = whole % 60
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  if (totalSeconds < 10 && !Number.isInteger(totalSeconds)) return `${totalSeconds.toFixed(2)}s`
  return `${seconds}s`
}

export function formatNumberSmart(value: number): string {
  if (!Number.isFinite(value)) return 'Unavailable'
  if (Number.isInteger(value) && Math.abs(value) < 1e15) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)
  }
  if (Math.abs(value) > 0 && Math.abs(value) < 0.01) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(value)
  }
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatChartTick(value: number | string): string {
  if (typeof value === 'string') {
    const ym = ISO_YEAR_MONTH.exec(value.trim())
    if (ym) {
      const date = new Date(Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 1))
      return new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(date)
    }
    return value.length > 18 ? `${value.slice(0, 17).trimEnd()}…` : value
  }
  if (!Number.isFinite(value)) return ''
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return formatNumberSmart(value)
}

export function formatCellValue(value: unknown, columnName = '', unitHint?: string | null): string {
  if (value == null) return 'NULL'
  if (typeof value === 'boolean') return value ? 'true' : 'false'

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'Unavailable'
    if (isIdentifierColumn(columnName) || isYearColumn(columnName)) {
      return Number.isInteger(value) ? String(value) : String(value)
    }
    if (unitHint === 'ms' || DURATION_MS.test(columnName)) {
      if (Math.abs(value) >= 1000) return formatDurationSeconds(value / 1000)
      return `${formatNumberSmart(value)} ms`
    }
    if (unitHint === 'sec' || DURATION_SEC.test(columnName)) {
      return formatDurationSeconds(value)
    }
    if (unitHint === 'min' || DURATION_MIN.test(columnName)) {
      return formatDurationSeconds(value * 60)
    }
    if (unitHint === 'percent' || PERCENT_NAME.test(columnName)) {
      return `${formatNumberSmart(value)}%`
    }
    const hintCurrency = unitHint ? CURRENCY_MAP.find(item => item.code === unitHint) : undefined
    const matchedCurrency = hintCurrency || CURRENCY_MAP.find(item => item.pattern.test(columnName))
    if (matchedCurrency) {
      return value < 0
        ? `-${matchedCurrency.symbol}${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value))}`
        : `${matchedCurrency.symbol}${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`
    }
    return formatNumberSmart(value)
  }

  const text = String(value)
  const ym = ISO_YEAR_MONTH.exec(text.trim())
  if (ym) {
    const date = new Date(Date.UTC(Number(ym[1]), Number(ym[2]) - 1, 1))
    return new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
  }
  const iso = ISO_DATE.exec(text.trim())
  if (iso) {
    const date = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])))
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date)
  }
  return text
}

export function chartKindLabel(kind: string): string {
  if (kind === 'horizontal_bar') return 'H-bar'
  if (kind === 'kpi') return 'KPI'
  return kind.charAt(0).toUpperCase() + kind.slice(1)
}
