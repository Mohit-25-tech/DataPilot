import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { Inspector } from '@/components/inspector'
import { ResultChart } from '@/components/query-results'
import { compatibleCharts, resolveChartAxes, toCsv } from '@/lib/charts'
import type { AgentResponse, QueryRows } from '@/lib/types'

const mockHistory: AgentResponse[] = []

vi.mock('@/components/providers', () => ({
  useHistory: () => ({
    history: mockHistory,
    add: vi.fn(),
    clear: vi.fn(),
    conversationId: 'sess-123',
    resetConversation: vi.fn(() => 'sess-456'),
  }),
  useActiveConnection: () => ({ activeConnectionId: 'demo', setActiveConnectionId: vi.fn() }),
}))

describe('Phase 13F.3 conversational metadata in Agent Inspector', () => {
  it('renders turn type and resolved question for contextual follow-ups', () => {
    mockHistory.length = 0
    mockHistory.push({
      request_id: 'req-follow-1',
      status: 'completed',
      question: 'Now show only the top 5.',
      intent: 'analytical_query',
      answer: 'Top 5 categories returned.',
      sql: 'SELECT category, SUM(rev) AS total_rev FROM sales GROUP BY category ORDER BY total_rev DESC LIMIT 5',
      validation: {
        allowed: true,
        policy_version: 'postgresql-analytics-v1',
        violations: [],
        validation_latency_ms: 4.1,
      },
      result: {
        columns: ['category', 'total_rev'],
        rows: [['Electronics', 5000]],
        returned_row_count: 1,
        truncated: false,
      },
      context: {
        session_id: 'sess-123',
        turn_type: 'followup',
        context_used: true,
        resolved_question: 'Show revenue by category. Follow-up: Now show only the top 5.',
        pending_clarification: false,
        context_turn_count: 2,
      },
      agent: { retry_count: 0, tool_call_count: 5, trace: [] },
      metrics: {
        total_latency_ms: 1200,
        input_tokens: 1000,
        output_tokens: 100,
        model_identifier: 'openai/gpt-oss-120b',
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
        cache_status: 'miss',
        cache_type: null,
        skipped_llm_calls: 0,
      },
    })

    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <Inspector />
      </QueryClientProvider>,
    )

    expect(screen.getByText('followup')).toBeInTheDocument()
    expect(screen.getByText('Used')).toBeInTheDocument()
    expect(screen.getByText(/Show revenue by category\. Follow-up: Now show only the top 5\./)).toBeInTheDocument()
  })

  it('shows Not required and Not applicable when no LLM or cache lookup occurred', () => {
    mockHistory.length = 0
    mockHistory.push({
      request_id: 'req-pres-1',
      status: 'completed',
      question: 'Show the same result as a table',
      intent: 'analytical_query',
      answer: 'Switched display view to table. No new query or LLM call was needed.',
      sql: 'SELECT category, SUM(rev) AS total_rev FROM sales GROUP BY category',
      validation: null,
      result: null,
      context: {
        session_id: 'sess-123',
        turn_type: 'presentation_only',
        context_used: true,
        resolved_question: 'Show revenue by category. [View as table]',
        pending_clarification: false,
        context_turn_count: 1,
        requested_chart_type: 'table',
      },
      agent: { retry_count: 0, tool_call_count: 0, trace: [] },
      metrics: {
        total_latency_ms: 1.5,
        input_tokens: null,
        output_tokens: null,
        model_identifier: null,
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
        cache_status: 'not_applicable',
        cache_type: null,
        skipped_llm_calls: 0,
      },
    })

    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <Inspector />
      </QueryClientProvider>,
    )

    expect(screen.getByText('Not required')).toBeInTheDocument()
    expect(screen.getByText('Not applicable')).toBeInTheDocument()
    expect(screen.getByText('presentation only')).toBeInTheDocument()
  })

  it('selects requested percentage metric across reordered columns and contextual refinements without recommendation', () => {
    const ordersResult: QueryRows = {
      columns: ['category', 'total_orders', 'returned_orders', 'return_rate_pct'],
      rows: [
        ['Books & Media', 1500, 500, 33.33],
        ['Home & Kitchen', 1500, 500, 33.33],
        ['Apparel', 1500, 0, 0],
      ],
      returned_row_count: 3,
      truncated: false,
    }
    const ordersAxes = resolveChartAxes(
      ordersResult,
      null,
      'What is the return rate by category? [Refinements: Order-based.]',
    )
    expect(ordersAxes.xName).toBe('category')
    expect(ordersAxes.yName).toBe('return_rate_pct')
    expect(
      compatibleCharts(
        ordersResult,
        'What is the return rate by category? [Refinements: Order-based.]',
        null,
      ),
    ).not.toContain('pie')

    // Reordered columns + Quantity-based refinement still selects return_rate_pct
    const qtyReordered: QueryRows = {
      columns: ['return_rate_pct', 'total_quantity', 'category', 'returned_quantity'],
      rows: [
        [33.33, 4500, 'Home & Kitchen', 1500],
        [0, 3000, 'Apparel', 0],
      ],
      returned_row_count: 2,
      truncated: false,
    }
    const qtyAxes = resolveChartAxes(
      qtyReordered,
      null,
      'What is the return rate by category? [Refinements: Quantity-based.]',
    )
    expect(qtyAxes.xName).toBe('category')
    expect(qtyAxes.yName).toBe('return_rate_pct')

    // Ordinary additive metric still picks the requested revenue column
    const revResult: QueryRows = {
      columns: ['category', 'order_count', 'revenue_usd'],
      rows: [
        ['Tech', 10, 500],
        ['Books', 20, 200],
      ],
      returned_row_count: 2,
      truncated: false,
    }
    expect(resolveChartAxes(revResult, null, 'Show total revenue by category').yName).toBe('revenue_usd')

    // Supporting columns remain preserved in CSV export
    const csv = toCsv(ordersResult)
    expect(csv.split('\r\n')[0]).toBe('"category","total_orders","returned_orders","return_rate_pct"')

    // ResultChart renders the selected rate axis caption even without backend recommendation
    render(
      <ResultChart
        kind="bar"
        result={ordersResult}
        question="What is the return rate by category? [Refinements: Order-based.]"
      />,
    )
    expect(screen.getByText(/Category vs Return rate pct/i)).toBeInTheDocument()
  })
})
