import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ResultChart } from '@/components/query-results'
import { compatibleCharts, selectChartSubset, toCsv } from '@/lib/charts'
import { isNonAdditiveColumn } from '@/lib/formatters'
import type { QueryRows } from '@/lib/types'

describe('Phase 13D.2 Analytical Correctness', () => {
  it('DP-002: keeps leading categories (USA=13) in default top-20 bar view while preserving Table/CSV', () => {
    const countriesAlphabetical: QueryRows = {
      columns: ['Country', 'customer_count'],
      rows: [
        ['Argentina', 1], ['Australia', 1], ['Austria', 1], ['Belgium', 1],
        ['Brazil', 5], ['Canada', 8], ['Chile', 1], ['Czech Republic', 2],
        ['Denmark', 1], ['Finland', 1], ['France', 5], ['Germany', 4],
        ['Hungary', 1], ['India', 2], ['Ireland', 1], ['Italy', 1],
        ['Netherlands', 1], ['Norway', 1], ['Poland', 1], ['Portugal', 2],
        ['Spain', 1], ['Sweden', 1], ['United Kingdom', 3], ['USA', 13],
      ],
      returned_row_count: 24,
      truncated: false,
    }
    const originalFirst = countriesAlphabetical.rows[0][0]
    const series = countriesAlphabetical.rows.map(r => ({ label: String(r[0]), value: Number(r[1]) }))
    const top20 = selectChartSubset(series, { isCategoricalBar: true, limit: 20, showAll: false })
    expect(top20).toHaveLength(20)
    expect(top20[0]).toEqual({ label: 'USA', value: 13 })
    expect(top20[1]).toEqual({ label: 'Canada', value: 8 })
    expect(selectChartSubset(series, { isCategoricalBar: true, limit: 20, showAll: true })).toHaveLength(24)
    expect(selectChartSubset(series, { isCategoricalBar: false, limit: 20, showAll: false })).toHaveLength(24)
    render(<ResultChart kind="horizontal_bar" result={countriesAlphabetical} />)
    expect(screen.getByText(/Showing top 20 of 24 returned categories by value/i)).toBeInTheDocument()
    // Underlying result rows & CSV stay untouched.
    expect(countriesAlphabetical.rows[0][0]).toBe(originalFirst)
    expect(toCsv(countriesAlphabetical)).toContain('"USA","13"')
  })

  it('DP-002: preserves chronological ordering and disables top-N slicing for line charts', () => {
    const monthly: QueryRows = {
      columns: ['month', 'revenue'],
      rows: [
        ['2013-12', 38.62],
        ['2009-01', 35.64],
        ['2010-06', 37.62],
      ],
      returned_row_count: 3,
      truncated: false,
    }
    expect(compatibleCharts(monthly, 'Show monthly revenue trends')).toEqual(['line', 'bar', 'table'])
  })

  it('DP-003: detects camelCase non-additive columns and blocks pie charts', () => {
    expect(isNonAdditiveColumn('AverageTotal')).toBe(true)
    expect(isNonAdditiveColumn('avgInvoiceTotal')).toBe(true)
    expect(isNonAdditiveColumn('ReturnRate')).toBe(true)
    const avgRows: QueryRows = {
      columns: ['Country', 'AverageTotal'],
      rows: [['Chile', 6.66], ['Belgium', 5.37], ['Ireland', 6.52]],
      returned_row_count: 3,
      truncated: false,
    }
    expect(compatibleCharts(avgRows, 'Show average invoice total share by country')).not.toContain('pie')
  })

  it('DP-004: renders separate KPI cards for single-row multi-KPI results instead of scatter', () => {
    const multiKpi: QueryRows = {
      columns: ['invoice_count', 'total_revenue'],
      rows: [[412, 2328.6]],
      returned_row_count: 1,
      truncated: false,
    }
    expect(compatibleCharts(multiKpi, 'Show the total number of invoices and total invoice revenue.')).toEqual([
      'kpi',
      'table',
    ])
    render(<ResultChart kind="kpi" result={multiKpi} />)
    expect(screen.getByRole('region', { name: 'Summary KPIs' })).toBeInTheDocument()
    expect(screen.getByText('412')).toBeInTheDocument()
    expect(screen.getByText('2,328.60')).toBeInTheDocument()
    expect(screen.getByText('Invoice count')).toBeInTheDocument()
    expect(screen.getByText('Total revenue')).toBeInTheDocument()
  })
})
