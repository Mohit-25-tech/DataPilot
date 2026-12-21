import { describe, expect, it } from 'vitest'
import { compatibleCharts, toCsv } from '@/lib/charts'
import type { QueryRows } from '@/lib/types'

const result = (columns: string[], rows: QueryRows['rows']): QueryRows => ({ columns, rows, returned_row_count: rows.length, truncated: false })

describe('chart recommendations and safe export', () => {
  it('chooses KPI, time-series, category, scatter and table from actual values', () => {
    expect(compatibleCharts(result(['count'], [[42]]))[0]).toBe('kpi')
    expect(compatibleCharts(result(['month', 'revenue'], [['2024-01', 10], ['2024-02', 12]]))[0]).toBe('line')
    expect(compatibleCharts(result(['genre', 'count'], [['Rock', 8], ['Jazz', 3]]))[0]).toBe('bar')
    expect(compatibleCharts(result(['genre', 'count'], [['Rock', 8], ['Jazz', 3]]), 'Genre distribution')[0]).toBe('pie')
    expect(compatibleCharts(result(['x', 'y'], [[1, 2], [3, 4]]))[0]).toBe('scatter')
    expect(compatibleCharts(result(['value'], []))).toEqual(['table'])
    expect(compatibleCharts(result(['name', 'price'], [['A', null]]))).toEqual(['table'])
  })

  it('preserves nulls and protects CSV exports from spreadsheet formulas', () => {
    expect(toCsv(result(['name', 'value'], [['=SUM(A1)', null], ['safe', 3]]))).toContain('"\'=SUM(A1)"')
    expect(toCsv(result(['name', 'value'], [['=SUM(A1)', null]]))).toContain('""')
    expect(toCsv(result(['name', 'value'], [['safe', -5]]))).toContain('"-5"')
    expect(toCsv(result(['name', 'value'], [['  =SUM(A1)', null]]))).toContain('"\'  =SUM(A1)"')
  })
})
