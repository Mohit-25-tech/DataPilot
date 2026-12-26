import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers, useActiveConnection } from '@/components/providers'
import { Workspace } from '@/components/workspace'
import type { AgentResponse } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  tables: vi.fn(),
  account: vi.fn(),
  ask: vi.fn(),
  createSavedQuery: vi.fn(),
  createVisualization: vi.fn(),
  resetConversation: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))

vi.mock('@/lib/api', () => {
  class MockApiError extends Error {
    constructor(message: string, readonly status: number, readonly code?: string) {
      super(message)
    }
  }
  return { ApiError: MockApiError, api: mocks }
})

const DEMO_CONN = {
  id: 'demo',
  name: 'Chinook Demo',
  db_type: 'sqlite' as const,
  host: null,
  port: null,
  database_name: 'chinook',
  username: null,
  tls_mode: null,
  allowed_schemas: [],
  allowed_tables: [],
  credential_version: 0,
  last_status: 'connected' as const,
  last_tested_at: null,
  is_demo: true,
}

const PG_CONN = {
  ...DEMO_CONN,
  id: 'pg-2',
  name: 'E-Commerce Analytics',
  db_type: 'postgresql' as const,
  database_name: 'ecommerce',
  is_demo: false,
}

function makeMetrics(latency = 1200) {
  return {
    total_latency_ms: latency,
    input_tokens: 120,
    output_tokens: 45,
    model_identifier: 'test-model',
    provider_attempts: [],
    fallback_count: 0,
    estimated_cost_usd: null,
  }
}

const TURN_1_CUSTOMERS: AgentResponse = {
  request_id: 'req-turn-1',
  status: 'completed',
  question: 'How many customers are in each country?',
  intent: 'analytical_query',
  answer: 'USA leads with 13 customers.',
  sql: 'SELECT Country, COUNT(*) AS customer_count FROM Customer GROUP BY Country ORDER BY customer_count DESC',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: {
    columns: ['Country', 'customer_count'],
    rows: [['USA', 13], ['Canada', 8]],
    returned_row_count: 2,
    truncated: false,
  },
  analysis: {
    pattern: 'grouped',
    answer: 'USA leads with 13 customers.',
    insights: [{ type: 'ranking', label: 'Top country', description: 'USA has 13 customers.' }],
    kpis: [{ label: 'Top customer count', value: 13 }],
    recommended_chart: { type: 'bar', x_key: 'Country', y_key: 'customer_count', compatible_types: ['bar', 'table'] },
    warnings: [],
    synthesis_latency_ms: 1,
  },
  context: {
    session_id: 'sess-1',
    turn_type: 'independent',
    context_used: false,
    resolved_question: 'How many customers are in each country?',
    pending_clarification: false,
    context_turn_count: 1,
  },
  agent: { retry_count: 0, tool_call_count: 3, trace: [] },
  metrics: makeMetrics(1100),
}

const TURN_2_REVENUE: AgentResponse = {
  request_id: 'req-turn-2',
  status: 'completed',
  question: 'Show total invoice revenue.',
  intent: 'analytical_query',
  answer: 'Total invoice revenue is $2,328.60.',
  sql: 'SELECT SUM(Total) AS total_revenue FROM Invoice',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: {
    columns: ['total_revenue'],
    rows: [[2328.6]],
    returned_row_count: 1,
    truncated: false,
  },
  analysis: {
    pattern: 'scalar',
    answer: 'Total invoice revenue is $2,328.60.',
    insights: [],
    kpis: [{ label: 'Total revenue', value: 2328.6, unit: 'currency' }],
    recommended_chart: { type: 'kpi', compatible_types: ['kpi', 'table'] },
    warnings: [],
    synthesis_latency_ms: 1,
  },
  context: {
    session_id: 'sess-1',
    turn_type: 'independent',
    context_used: false,
    resolved_question: 'Show total invoice revenue.',
    pending_clarification: false,
    context_turn_count: 2,
  },
  agent: { retry_count: 0, tool_call_count: 3, trace: [] },
  metrics: makeMetrics(950),
}

const TURN_3_CLARIFICATION: AgentResponse = {
  request_id: 'req-turn-3',
  status: 'clarification_required',
  question: 'What is the return rate by category?',
  intent: 'clarification',
  answer: 'Do you mean order-based, item-based, or quantity-based return rate?',
  sql: null,
  validation: null,
  result: null,
  analysis: null,
  context: {
    session_id: 'sess-1',
    turn_type: 'independent',
    context_used: false,
    pending_clarification: true,
    context_turn_count: 2,
  },
  agent: { retry_count: 0, tool_call_count: 0, trace: [] },
  metrics: makeMetrics(350),
}

const TURN_4_RESOLVED: AgentResponse = {
  request_id: 'req-turn-4',
  status: 'completed',
  question: 'Order-based.',
  intent: 'analytical_query',
  answer: 'Electronics leads with an 11.4% order-based return rate.',
  sql: 'SELECT category, 11.4 AS return_rate_pct FROM categories',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: {
    columns: ['category', 'return_rate_pct'],
    rows: [['Electronics', 11.4], ['Apparel', 5.2]],
    returned_row_count: 2,
    truncated: false,
  },
  analysis: {
    pattern: 'grouped',
    answer: 'Electronics leads with an 11.4% order-based return rate.',
    insights: [{ type: 'ranking', label: 'Highest rate', description: 'Electronics at 11.4%.' }],
    kpis: [{ label: 'Highest return rate', value: 11.4, unit: 'percent' }],
    recommended_chart: { type: 'bar', x_key: 'category', y_key: 'return_rate_pct', compatible_types: ['bar', 'table'] },
    warnings: [],
    synthesis_latency_ms: 1,
  },
  context: {
    session_id: 'sess-1',
    turn_type: 'clarification_response',
    context_used: true,
    resolved_question: 'What is the order-based return rate by category?',
    pending_clarification: false,
    context_turn_count: 3,
  },
  agent: { retry_count: 0, tool_call_count: 3, trace: [] },
  metrics: makeMetrics(1400),
}

function renderWorkspace() {
  function SwitchConnectionButtons() {
    const { setActiveConnectionId } = useActiveConnection()
    return (
      <>
        <button type="button" onClick={() => setActiveConnectionId('pg-2')}>
          Switch to PG
        </button>
        <button type="button" onClick={() => setActiveConnectionId('demo')}>
          Switch to Demo
        </button>
      </>
    )
  }

  return render(
    <Providers>
      <SwitchConnectionButtons />
      <Workspace />
    </Providers>,
  )
}

function isBefore(a: Element, b: Element) {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.connections.mockResolvedValue([DEMO_CONN, PG_CONN])
  mocks.tables.mockResolvedValue({
    database: { database_type: 'sqlite', database_name: 'Chinook', connection_status: 'connected', table_count: 1 },
    tables: [{ name: 'Customer', column_count: 5, row_count: 59 }],
  })
  mocks.account.mockResolvedValue({
    id: 'u-1',
    email: 'a@example.com',
    display_name: null,
    theme: 'dark',
    preferred_connection_id: 'demo',
    default_chart_type: 'auto',
  })
  mocks.createSavedQuery.mockResolvedValue({
    id: 'sq-1',
    title: 'Saved',
    description: null,
    question: TURN_1_CUSTOMERS.question,
    sql_text: TURN_1_CUSTOMERS.sql,
    connection_id: 'demo',
    created_at: '2026-12-26T00:00:00Z',
    updated_at: '2026-12-26T00:00:00Z',
  })
  mocks.createVisualization.mockResolvedValue({
    id: 'viz-1',
    saved_query_id: 'sq-1',
    title: 'Saved chart',
    chart_type: 'bar',
    config: {},
    created_at: '2026-12-26T00:00:00Z',
    updated_at: '2026-12-26T00:00:00Z',
  })
  mocks.resetConversation.mockResolvedValue(undefined)
})

describe('Phase 15A.2 Conversation UI & Chart Persistence', () => {
  it('keeps previous charts, KPIs, and actions inside their own turns and renders pending questions below them', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const secondCall = deferred<AgentResponse>()
    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockImplementationOnce(() => secondCall.promise)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    // Turn 1 completes
    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    // Turn 2 is pending — must render below Turn 1's results and actions
    await user.type(composer, TURN_2_REVENUE.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))

    const pendingTurn = await screen.findByTestId('pending-turn')
    const [firstArticle] = screen.getAllByRole('article')
    expect(within(pendingTurn).getByText(TURN_2_REVENUE.question)).toBeInTheDocument()
    expect(within(pendingTurn).getByText(/Waiting for the agent response/i)).toBeInTheDocument()
    expect(within(firstArticle).getByRole('button', { name: 'Save visualization' })).toBeInTheDocument()
    expect(isBefore(firstArticle, pendingTurn)).toBe(true)

    // Turn 2 resolves — both turns remain visible in strict chronological order
    secondCall.resolve(TURN_2_REVENUE)
    expect(await screen.findByText(TURN_2_REVENUE.answer)).toBeInTheDocument()

    const articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(2)
    expect(isBefore(articles[0], articles[1])).toBe(true)
    expect(within(articles[0]).getByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()
    expect(within(articles[0]).getByText('Top customer count')).toBeInTheDocument()
    expect(within(articles[0]).getByRole('button', { name: 'Save visualization' })).toBeInTheDocument()
    expect(within(articles[1]).getByText(TURN_2_REVENUE.answer)).toBeInTheDocument()
    expect(within(articles[1]).getAllByText(/2,328\.60/)).toHaveLength(2)
  })

  it('never leaks previous KPIs, charts, tables, or action buttons into a clarification turn', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockResolvedValueOnce(TURN_3_CLARIFICATION)
      .mockResolvedValueOnce(TURN_4_RESOLVED)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    await user.type(composer, TURN_3_CLARIFICATION.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_3_CLARIFICATION.answer)).toBeInTheDocument()

    let articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(2)
    // Turn 1 keeps its own KPI and results
    expect(within(articles[0]).getByText('Top customer count')).toBeInTheDocument()
    expect(within(articles[0]).getByRole('button', { name: 'Save query' })).toBeInTheDocument()
    // Turn 2 (clarification) has no KPI, chart, table, or action buttons
    expect(within(articles[1]).queryByText('Top customer count')).not.toBeInTheDocument()
    expect(within(articles[1]).queryByText('Results')).not.toBeInTheDocument()
    expect(within(articles[1]).queryByRole('button', { name: 'Save query' })).not.toBeInTheDocument()
    expect(within(articles[1]).queryByRole('button', { name: 'Save visualization' })).not.toBeInTheDocument()
    expect(isBefore(articles[0], articles[1])).toBe(true)

    // User answers clarification — Turn 3 renders below Turn 2 with its own results
    await user.type(composer, TURN_4_RESOLVED.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_4_RESOLVED.answer)).toBeInTheDocument()

    articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(3)
    expect(isBefore(articles[1], articles[2])).toBe(true)
    expect(within(articles[2]).getByText('Highest return rate')).toBeInTheDocument()
    expect(within(articles[1]).queryByText('Highest return rate')).not.toBeInTheDocument()
  })

  it('preserves completed turns on failure, places Retry below them, and appends the retried turn below', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const { ApiError } = await import('@/lib/api')
    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockRejectedValueOnce(new ApiError('Temporary upstream timeout.', 500, 'UPSTREAM_ERROR'))
      .mockResolvedValueOnce(TURN_2_REVENUE)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    await user.type(composer, TURN_2_REVENUE.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))

    const errorAlert = await screen.findByRole('alert')
    const [firstArticle] = screen.getAllByRole('article')
    expect(isBefore(firstArticle, errorAlert)).toBe(true)
    expect(within(firstArticle).getByText(/Showing results from the previous completed query/i)).toBeInTheDocument()
    expect(within(firstArticle).getByText(/Previous query actions:/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Retry/i }))
    expect(await screen.findByText(TURN_2_REVENUE.answer)).toBeInTheDocument()

    const articles = screen.getAllByRole('article')
    expect(articles).toHaveLength(2)
    expect(isBefore(articles[0], articles[1])).toBe(true)
    expect(screen.queryByText(/Showing results from the previous completed query/i)).not.toBeInTheDocument()
  })

  it('binds Save query, Save visualization, and Inspect trace actions to their historical turn', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockResolvedValueOnce(TURN_2_REVENUE)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    await user.type(composer, TURN_2_REVENUE.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_2_REVENUE.answer)).toBeInTheDocument()

    const [turn1Article, turn2Article] = screen.getAllByRole('article')
    expect(within(turn1Article).getByRole('link', { name: /Inspect trace/i })).toHaveAttribute(
      'href',
      '/app/inspector?req=req-turn-1',
    )
    expect(within(turn2Article).getByRole('link', { name: /Inspect trace/i })).toHaveAttribute(
      'href',
      '/app/inspector?req=req-turn-2',
    )

    // Save query from Turn 1 (even though Turn 2 is latest)
    await user.click(within(turn1Article).getByRole('button', { name: 'Save query' }))
    await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalledWith(expect.objectContaining({
      question: TURN_1_CUSTOMERS.question,
      sql_text: TURN_1_CUSTOMERS.sql,
      connection_id: 'demo',
    })))
    expect(await within(turn1Article).findByText(/Saved to your Saved Queries library/i)).toBeInTheDocument()
    expect(within(turn2Article).queryByText(/Saved to your Saved Queries library/i)).not.toBeInTheDocument()

    // Save visualization from Turn 1 (even though Turn 2 is latest)
    mocks.createSavedQuery.mockClear()
    await user.click(within(turn1Article).getByRole('button', { name: 'Save visualization' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Save visualization' }))
    await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalledWith(expect.objectContaining({
      title: TURN_1_CUSTOMERS.question,
      question: TURN_1_CUSTOMERS.question,
      sql_text: TURN_1_CUSTOMERS.sql,
      connection_id: 'demo',
    })))
    await waitFor(() => expect(mocks.createVisualization).toHaveBeenCalledWith(expect.objectContaining({
      title: TURN_1_CUSTOMERS.question,
      chart_type: 'bar',
      config: { x_key: 'Country', y_key: 'customer_count' },
    })))
    expect(within(turn2Article).queryByText(/Visualization saved/i)).not.toBeInTheDocument()
  })

  it('gives multiple rendered charts independent identifiers, controls, cardinality toggles, and no colliding DOM IDs', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const highCardinalityTurn: AgentResponse = {
      ...TURN_1_CUSTOMERS,
      request_id: 'req-hc-1',
      question: 'Show revenue by all 22 countries',
      answer: 'USA leads across 22 countries.',
      result: {
        columns: ['Country', 'revenue'],
        rows: Array.from({ length: 22 }, (_, i) => [`Country ${i + 1}`, (22 - i) * 100]),
        returned_row_count: 22,
        truncated: false,
      },
      analysis: {
        ...TURN_1_CUSTOMERS.analysis!,
        recommended_chart: { type: 'bar', x_key: 'Country', y_key: 'revenue', compatible_types: ['bar', 'table'] },
      },
    }

    mocks.ask
      .mockResolvedValueOnce(highCardinalityTurn)
      .mockResolvedValueOnce(TURN_4_RESOLVED)

    const { container } = renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, highCardinalityTurn.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(highCardinalityTurn.answer)).toBeInTheDocument()

    await user.type(composer, TURN_4_RESOLVED.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_4_RESOLVED.answer)).toBeInTheDocument()

    const regions = screen.getAllByRole('region', { name: 'Query results' })
    expect(regions).toHaveLength(2)
    expect(regions[0]).toHaveAttribute('data-request-id', 'req-hc-1')
    expect(regions[1]).toHaveAttribute('data-request-id', 'req-turn-4')

    // Ensure no duplicate HTML id attributes exist anywhere across rendered chart sections
    const ids = Array.from(container.querySelectorAll('[data-request-id] [id]')).map(el => el.getAttribute('id'))
    expect(new Set(ids).size).toBe(ids.length)

    // Independent cardinality control and view toggle on Turn 1 do not affect Turn 2
    await user.click(within(regions[0]).getByRole('button', { name: 'Show all 22' }))
    expect(within(regions[0]).getByText(/Showing all 22 returned categories/i)).toBeInTheDocument()
    expect(within(regions[1]).queryByText(/returned categories/i)).not.toBeInTheDocument()

    await user.click(within(regions[0]).getByRole('button', { name: 'Table' }))
    expect(within(regions[0]).getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(regions[1]).getByRole('button', { name: 'Bar' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('ignores delayed responses from cancelled requests and across DB switch round-trips', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const cancelledCall = deferred<AgentResponse>()
    const roundTripStaleCall = deferred<AgentResponse>()
    const roundTripErrorCall = deferred<AgentResponse>()
    mocks.ask
      .mockImplementationOnce(() => cancelledCall.promise)
      .mockImplementationOnce(() => roundTripStaleCall.promise)
      .mockImplementationOnce(() => roundTripErrorCall.promise)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    // 1. User clicks Cancel, then the underlying promise resolves late — must NOT populate history
    await user.type(composer, 'Cancelled question')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByTestId('pending-turn')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    cancelledCall.resolve(TURN_1_CUSTOMERS)

    await waitFor(() => expect(screen.queryByTestId('pending-turn')).not.toBeInTheDocument())
    expect(screen.queryByText(TURN_1_CUSTOMERS.answer)).not.toBeInTheDocument()

    // 2. User switches DB demo -> pg-2 -> demo while old demo request is in flight — late resolve must be ignored
    await user.type(composer, 'Stale round-trip question')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByTestId('pending-turn')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Switch to PG' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Demo' }))
    roundTripStaleCall.resolve(TURN_2_REVENUE)

    await waitFor(() => expect(screen.queryByTestId('pending-turn')).not.toBeInTheDocument())
    expect(screen.queryByText(TURN_2_REVENUE.answer)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // 3. Delayed rejection after switching DB must NOT show an error or cancellation notice
    await user.type(composer, 'Stale failing question')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByTestId('pending-turn')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Switch to PG' }))
    roundTripErrorCall.reject(new Error('Late upstream error'))

    await waitFor(() => expect(screen.queryByTestId('pending-turn')).not.toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(/Request cancelled/i)).not.toBeInTheDocument()
  })

  it('applies presentation_only chart switches only to the targeted latest turn with results', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const presentationTurn: AgentResponse = {
      request_id: 'req-turn-3-table',
      status: 'completed',
      question: 'Show that as a table',
      intent: 'presentation',
      answer: 'Switched the latest result view to a table.',
      sql: null,
      validation: null,
      result: null,
      analysis: null,
      context: {
        session_id: 'sess-1',
        turn_type: 'presentation_only',
        context_used: true,
        resolved_question: 'Show the previous result as a table.',
        pending_clarification: false,
        context_turn_count: 2,
        requested_chart_type: 'table',
      },
      agent: { retry_count: 0, tool_call_count: 0, trace: [] },
      metrics: makeMetrics(120),
    }

    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockResolvedValueOnce(TURN_4_RESOLVED)
      .mockResolvedValueOnce(presentationTurn)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    await user.type(composer, TURN_4_RESOLVED.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_4_RESOLVED.answer)).toBeInTheDocument()

    await user.type(composer, presentationTurn.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(presentationTurn.answer)).toBeInTheDocument()

    const [turn1Article, turn2Article, turn3Article] = screen.getAllByRole('article')
    // Turn 1 remains in Bar chart mode
    expect(within(turn1Article).getByRole('button', { name: 'Bar' })).toHaveAttribute('aria-pressed', 'true')
    // Turn 2 switches to Table mode
    expect(within(turn2Article).getByRole('button', { name: 'Table' })).toHaveAttribute('aria-pressed', 'true')
    // Turn 3 (presentation_only) does not duplicate a chart or table
    expect(within(turn3Article).queryByRole('button', { name: 'Save visualization' })).not.toBeInTheDocument()
  })

  it('clears all turns and ignores stale responses on New conversation and database switch', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const staleCall = deferred<AgentResponse>()
    mocks.ask
      .mockResolvedValueOnce(TURN_1_CUSTOMERS)
      .mockImplementationOnce(() => staleCall.promise)

    renderWorkspace()
    const composer = screen.getByLabelText('Ask an analytics question')

    await user.type(composer, TURN_1_CUSTOMERS.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1_CUSTOMERS.answer)).toBeInTheDocument()

    // New conversation clears history
    await user.click(screen.getByRole('button', { name: 'New conversation' }))
    expect(screen.queryByText(TURN_1_CUSTOMERS.answer)).not.toBeInTheDocument()
    expect(mocks.resetConversation).toHaveBeenCalledTimes(1)

    // In-flight request aborted/ignored across database switch
    await user.type(composer, 'Stale question on demo')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByTestId('pending-turn')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Switch to PG' }))
    staleCall.resolve(TURN_2_REVENUE)

    await waitFor(() => expect(screen.queryByTestId('pending-turn')).not.toBeInTheDocument())
    expect(screen.queryByText(TURN_2_REVENUE.answer)).not.toBeInTheDocument()
    expect(screen.queryByText(/Request cancelled/i)).not.toBeInTheDocument()
  })
})
