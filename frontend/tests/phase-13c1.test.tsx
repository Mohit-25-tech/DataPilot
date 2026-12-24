import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Providers, useHistory } from '@/components/providers'
import { QueryResults } from '@/components/query-results'
import { Workspace } from '@/components/workspace'
import { compatibleCharts, resolveChartAxes, toCsv } from '@/lib/charts'
import { formatCellValue, humanizeColumnLabel } from '@/lib/formatters'
import type { AgentResponse, QueryRows } from '@/lib/types'
import userEvent from '@testing-library/user-event'

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message)
    }
  },
  api: { ask: vi.fn(), tables: vi.fn().mockRejectedValue(new Error('skip')), account: vi.fn().mockRejectedValue(new Error('skip')) },
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))

const rows = (columns: string[], data: QueryRows['rows'], truncated = false): QueryRows => ({
  columns,
  rows: data,
  returned_row_count: data.length,
  truncated,
})

describe('Phase 13C.1 formatting, chart selection, and workspace rendering', () => {
  it('humanizes headers and formats durations, currencies, IDs, and dates without mutating raw CSV', () => {
    expect(humanizeColumnLabel('total_revenue_usd')).toBe('Total revenue usd')
    expect(humanizeColumnLabel('COUNT(*)')).toBe('Count')
    expect(formatCellValue(5286953, 'Milliseconds')).toBe('1h 28m 7s')
    expect(formatCellValue(1250.5, 'revenue_usd')).toBe('$1,250.50')
    expect(formatCellValue(1250.5, 'revenue')).toBe('1,250.50') // never guess currency
    expect(formatCellValue(2024, 'year')).toBe('2024') // no comma on year
    expect(formatCellValue(1042, 'customer_id')).toBe('1042') // no comma on ID
    expect(formatCellValue('2024-03', 'month')).toContain('Mar 2024')

    const raw = rows(['TrackName', 'Milliseconds'], [['Song A', 5286953]])
    const csv = toCsv(raw)
    expect(csv).toContain('"TrackName","Milliseconds"')
    expect(csv).toContain('"Song A","5286953"')
  })

  it('chooses horizontal_bar for ranked data, blocks pie on invalid distributions, and resolves x_key/y_key', () => {
    const ranked = rows(['Name', 'Album', 'Milliseconds'], [['A', 'X', 5000], ['B', 'Y', 4000], ['C', 'Z', 3000]])
    const rec = { type: 'horizontal_bar' as const, x_key: 'Name', y_key: 'Milliseconds' }
    expect(resolveChartAxes(ranked, rec)).toEqual({ xIndex: 0, yIndex: 2, xName: 'Name', yName: 'Milliseconds' })
    expect(compatibleCharts(ranked, 'Show top 3 longest tracks', rec)[0]).toBe('horizontal_bar')

    // Negative values block pie
    const neg = rows(['cat', 'profit'], [['A', 10], ['B', -5], ['C', 4]])
    expect(compatibleCharts(neg, 'profit share')).not.toContain('pie')

    // Truncated results block pie
    const trunc = rows(['cat', 'count'], [['A', 10], ['B', 5]], true)
    expect(compatibleCharts(trunc, 'distribution')).not.toContain('pie')

    // Non-additive average blocks pie
    const avg = rows(['team', 'avg_score'], [['A', 80], ['B', 90]])
    expect(compatibleCharts(avg, 'share')).not.toContain('pie')

    // Duplicate labels force table fallback
    const dups = rows(['cat', 'val'], [['A', 10], ['A', 20]])
    expect(compatibleCharts(dups)).toEqual(['table'])

    // Identifier columns are never plotted as numeric measures
    const ids = rows(['name', 'customer_id'], [['A', 1], ['B', 2]])
    expect(compatibleCharts(ids)).toEqual(['table'])
  })

  it('renders intelligent insights, KPIs, and warnings in Workspace and stays compatible without analysis', async () => {
    const user = userEvent.setup()
    const rich: AgentResponse = {
      request_id: 'rich-1',
      status: 'completed',
      question: 'Which five countries generate the most revenue?',
      intent: 'analytical_query',
      answer: 'Among the 3 returned rows, USA leads with 523.06 for revenue.',
      sql: 'SELECT Country, SUM(Total) AS revenue FROM Invoice GROUP BY Country ORDER BY revenue DESC LIMIT 3',
      validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
      result: rows(['Country', 'revenue'], [['USA', 523.06], ['Canada', 303.96], ['France', 195.1]]),
      analysis: {
        pattern: 'ranked',
        answer: 'Among the 3 returned rows, USA leads with 523.06 for revenue.',
        insights: [
          { type: 'ranking', label: 'Highest country', description: 'USA leads with 523.06.' },
          { type: 'comparison', label: 'Runner-up comparison', description: 'Canada follows with 303.96.' },
        ],
        kpis: [
          { label: 'Top Country', value: 523.06, detail: 'USA' },
          { label: 'Returned total', value: 1022.12, detail: '3 rows' },
        ],
        recommended_chart: {
          type: 'horizontal_bar',
          x_key: 'Country',
          y_key: 'revenue',
          compatible_types: ['horizontal_bar', 'bar', 'table'],
        },
        warnings: ['Query used a LIMIT clause; summaries reflect only the returned rows.'],
        synthesis_latency_ms: 0.4,
      },
      agent: { retry_count: 0, tool_call_count: 5, trace: [] },
      metrics: {
        total_latency_ms: 4200,
        input_tokens: 100,
        output_tokens: 40,
        model_identifier: 'groq-test',
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
      },
    }

    function Seed() {
      const { add } = useHistory()
      return <button type="button" onClick={() => add(rich)}>Seed rich</button>
    }

    render(
      <Providers>
        <Seed />
        <Workspace />
      </Providers>,
    )
    await user.click(screen.getByRole('button', { name: 'Seed rich' }))
    expect(screen.getByText('Key insights')).toBeInTheDocument()
    expect(screen.getByText('Highest country:')).toBeInTheDocument()
    expect(screen.getByText('Top Country')).toBeInTheDocument()
    expect(screen.getByText(/LIMIT clause/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'H-bar' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: 'Pie' })).not.toBeInTheDocument()
  })

  it('respects preferredChart when compatible and preserves backward compatibility without analysis', () => {
    const legacy: AgentResponse = {
      request_id: 'legacy-1',
      status: 'completed',
      question: 'Revenue by country',
      intent: 'analytical_query',
      answer: 'Returned 2 rows.',
      sql: 'SELECT Country, revenue FROM Invoice',
      validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
      result: rows(['Country', 'revenue'], [['USA', 100], ['Canada', 50]]),
      agent: { retry_count: 0, tool_call_count: 5, trace: [] },
      metrics: {
        total_latency_ms: 200,
        input_tokens: null,
        output_tokens: null,
        model_identifier: null,
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
      },
    }
    render(<QueryResults response={legacy} preferredChart="table" />)
    expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('USA')).toBeInTheDocument()
  })
})
