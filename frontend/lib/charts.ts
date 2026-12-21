import type { QueryRows } from './types'

export type ChartKind = 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}(-\d{2})?/.test(value) && !Number.isNaN(Date.parse(value))

export function compatibleCharts(result: QueryRows, question = ''): ChartKind[] {
  const { columns, rows } = result
  if (!rows.length || !columns.length) return ['table']
  if (rows.length === 1 && columns.length === 1) return ['kpi', 'table']
  if (columns.length < 2) return ['table']
  const first = rows.map(row => row[0]).filter(value => value != null)
  const second = rows.map(row => row[1]).filter(value => value != null)
  if (!first.length || !second.length) return ['table']
  if (first.every(isDate) && second.every(isNumber)) return ['line', 'bar', 'table']
  if (first.every(isNumber) && second.every(isNumber)) return ['scatter', 'line', 'table']
  if (first.every(value => typeof value === 'string' || isNumber(value)) && second.every(isNumber)) {
    const pie = rows.length <= 8 && second.every(value => isNumber(value) && value >= 0) && second.some(value => isNumber(value) && value > 0)
    const options: ChartKind[] = ['bar']
    if (pie) options.push('pie')
    options.push('table')
    if (pie && /share|distribution|breakdown|proportion/i.test(question)) return ['pie', 'bar', 'table']
    return options
  }
  return ['table']
}

function safeCell(value: unknown) {
  const text = value == null ? '' : String(value)
  const escaped = typeof value === 'string' && /^\s*[=+@\-]/.test(text) ? `'${text}` : text
  return `"${escaped.replaceAll('"', '""')}"`
}

export function toCsv(result: QueryRows) {
  return [result.columns.map(safeCell), ...result.rows.map(row => row.map(safeCell))].map(row => row.join(',')).join('\r\n')
}
