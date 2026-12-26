import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Providers } from '@/components/providers'
import { Workspace } from '@/components/workspace'
import { Dashboards } from '@/components/dashboards'
import type { AgentResponse, DashboardDetail } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  tables: vi.fn(),
  account: vi.fn(),
  ask: vi.fn(),
  createSavedQuery: vi.fn(),
  createVisualization: vi.fn(),
  dashboards: vi.fn(),
  dashboard: vi.fn(),
  createDashboard: vi.fn(),
  addDashboardItem: vi.fn(),
  removeDashboardItem: vi.fn(),
  reorderDashboardItems: vi.fn(),
  refreshDashboard: vi.fn(),
  visualizations: vi.fn(),
  executeSavedQuery: vi.fn(),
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

function makeMetrics() {
  return {
    total_latency_ms: 850,
    input_tokens: 100,
    output_tokens: 35,
    model_identifier: 'test-model',
    provider_attempts: [],
    fallback_count: 0,
    estimated_cost_usd: null,
  }
}

const TURN_1: AgentResponse = {
  request_id: 'req-hist-1',
  status: 'completed',
  question: 'How many customers are in each country?',
  intent: 'analytical_query',
  answer: 'USA leads with 13 customers.',
  sql: 'SELECT Country, COUNT(*) AS customer_count FROM Customer GROUP BY Country',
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
    insights: [],
    kpis: [{ label: 'Top country', value: 13 }],
    recommended_chart: { type: 'bar', x_key: 'Country', y_key: 'customer_count', compatible_types: ['bar', 'table'] },
    warnings: [],
    synthesis_latency_ms: 1,
  },
  context: {
    session_id: 'sess-15a4',
    turn_type: 'independent',
    context_used: false,
    resolved_question: 'How many customers are in each country?',
    pending_clarification: false,
    context_turn_count: 1,
  },
  agent: { retry_count: 0, tool_call_count: 2, trace: [] },
  metrics: makeMetrics(),
}

const TURN_2: AgentResponse = {
  ...TURN_1,
  request_id: 'req-latest-2',
  question: 'Total invoice revenue?',
  answer: 'Total revenue is $2,328.60.',
  sql: 'SELECT SUM(Total) AS total_revenue FROM Invoice',
  result: { columns: ['total_revenue'], rows: [[2328.6]], returned_row_count: 1, truncated: false },
  analysis: {
    pattern: 'scalar',
    answer: 'Total revenue is $2,328.60.',
    insights: [],
    kpis: [{ label: 'Total revenue', value: 2328.6, unit: 'currency' }],
    recommended_chart: { type: 'kpi', compatible_types: ['kpi', 'table'] },
    warnings: [],
    synthesis_latency_ms: 1,
  },
}

const TWO_WIDGET_DASHBOARD: DashboardDetail = {
  id: 'd-exec',
  title: 'Executive Overview',
  description: 'Core metrics',
  item_count: 2,
  created_at: '2026-12-26T00:00:00Z',
  updated_at: '2026-12-26T00:00:00Z',
  items: [
    {
      id: 'item-1',
      dashboard_id: 'd-exec',
      visualization_id: 'viz-1',
      position: 0,
      width: 'half',
      visualization_title: 'Customer Count',
      chart_type: 'kpi',
      config: {},
      saved_query_id: 'sq-demo',
      question: 'How many customers?',
      sql_text: 'SELECT COUNT(*) AS cnt FROM Customer',
      connection_id: 'demo',
    },
    {
      id: 'item-2',
      dashboard_id: 'd-exec',
      visualization_id: 'viz-2',
      position: 1,
      width: 'half',
      visualization_title: 'PG Orders',
      chart_type: 'kpi',
      config: {},
      saved_query_id: 'sq-pg',
      question: 'How many orders?',
      sql_text: 'SELECT COUNT(*) AS order_cnt FROM public.orders',
      connection_id: 'pg-conn-1',
    },
  ],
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

function renderDashboards() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <Dashboards />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState({}, '', '/')
  mocks.connections.mockResolvedValue([DEMO_CONN])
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
  mocks.dashboards.mockResolvedValue([
    {
      id: 'd-exec',
      title: 'Executive Overview',
      description: 'Core metrics',
      item_count: 2,
      created_at: '2026-12-26T00:00:00Z',
      updated_at: '2026-12-26T00:00:00Z',
    },
  ])
  mocks.dashboard.mockResolvedValue(TWO_WIDGET_DASHBOARD)
  mocks.visualizations.mockResolvedValue([])
  mocks.createSavedQuery.mockResolvedValue({
    id: 'sq-new',
    title: 'Saved',
    description: null,
    question: TURN_1.question,
    sql_text: TURN_1.sql,
    connection_id: 'demo',
    created_at: '2026-12-26T00:00:00Z',
    updated_at: '2026-12-26T00:00:00Z',
  })
  mocks.createVisualization.mockResolvedValue({
    id: 'viz-new',
    saved_query_id: 'sq-new',
    title: 'Saved chart',
    chart_type: 'bar',
    config: {},
    created_at: '2026-12-26T00:00:00Z',
    updated_at: '2026-12-26T00:00:00Z',
  })
  mocks.createDashboard.mockResolvedValue({
    id: 'd-new',
    title: 'Q4 Revenue',
    description: 'Regional summary',
    item_count: 0,
    created_at: '2026-12-26T00:00:00Z',
    updated_at: '2026-12-26T00:00:00Z',
  })
  mocks.addDashboardItem.mockResolvedValue(TWO_WIDGET_DASHBOARD)
})

describe('Phase 15A.4 Dashboard & Chart Workflows', () => {
  it('saves historical Turn 1 directly to an existing dashboard without touching Turn 2', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    mocks.ask.mockResolvedValueOnce(TURN_1).mockResolvedValueOnce(TURN_2)

    render(
      <Providers>
        <Workspace />
      </Providers>,
    )
    const composer = screen.getByLabelText('Ask an analytics question')
    await user.type(composer, TURN_1.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1.answer)).toBeInTheDocument()

    await user.type(composer, TURN_2.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_2.answer)).toBeInTheDocument()

    const [turn1Article, turn2Article] = screen.getAllByRole('article')
    await user.click(within(turn1Article).getByRole('button', { name: 'Save visualization' }))
    const dialog = await screen.findByRole('dialog')

    // Standalone option remains the default.
    expect(within(dialog).getByRole('button', { name: 'Library only' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(dialog).getByRole('button', { name: 'Existing dashboard' }))
    await user.click(await within(dialog).findByRole('combobox', { name: 'Select dashboard' }))
    await user.click(await screen.findByRole('option', { name: 'Executive Overview' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save & add to dashboard' }))

    await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalledWith(expect.objectContaining({
      question: TURN_1.question,
      sql_text: TURN_1.sql,
      connection_id: 'demo',
    })))
    await waitFor(() => expect(mocks.createVisualization).toHaveBeenCalledWith(expect.objectContaining({
      saved_query_id: 'sq-new',
      chart_type: 'bar',
      config: { x_key: 'Country', y_key: 'customer_count' },
    })))
    await waitFor(() => expect(mocks.addDashboardItem).toHaveBeenCalledWith('d-exec', {
      visualization_id: 'viz-new',
      width: 'half',
    }))
    expect(mocks.createDashboard).not.toHaveBeenCalled()
    expect(await within(turn1Article).findByText(/added to “Executive Overview”/i)).toBeInTheDocument()
    expect(within(turn2Article).queryByText(/Executive Overview/i)).not.toBeInTheDocument()
  })

  it('creates a new dashboard from Save Visualization and avoids duplicates on retry', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const { ApiError } = await import('@/lib/api')
    mocks.ask.mockResolvedValueOnce(TURN_1)
    mocks.addDashboardItem
      .mockRejectedValueOnce(new ApiError('Transient error attaching chart.', 503))
      .mockResolvedValueOnce(TWO_WIDGET_DASHBOARD)

    render(
      <Providers>
        <Workspace />
      </Providers>,
    )
    const composer = screen.getByLabelText('Ask an analytics question')
    await user.type(composer, TURN_1.question)
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(TURN_1.answer)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save visualization' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'New dashboard' }))

    const submit = within(dialog).getByRole('button', { name: 'Create & save chart' })
    expect(submit).toBeDisabled()

    await user.type(within(dialog).getByLabelText('Dashboard title'), 'Q4 Revenue')
    await user.type(within(dialog).getByLabelText('Description (optional)'), 'Regional summary')
    await user.click(submit)

    expect(await within(dialog).findByText('Transient error attaching chart.')).toBeInTheDocument()
    expect(mocks.createSavedQuery).toHaveBeenCalledTimes(1)
    expect(mocks.createVisualization).toHaveBeenCalledTimes(1)
    expect(mocks.createDashboard).toHaveBeenCalledTimes(1)
    expect(mocks.addDashboardItem).toHaveBeenCalledTimes(1)

    // Retry attaches the already-created visualization to the already-created dashboard (zero duplicates).
    await user.click(within(dialog).getByRole('button', { name: 'Create & save chart' }))
    await waitFor(() => expect(mocks.addDashboardItem).toHaveBeenCalledTimes(2))
    expect(mocks.createSavedQuery).toHaveBeenCalledTimes(1)
    expect(mocks.createVisualization).toHaveBeenCalledTimes(1)
    expect(mocks.createDashboard).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/new dashboard “Q4 Revenue”/i)).toBeInTheDocument()
  })

  it('executes individual dashboard charts independently with loading, error, unavailable connection, and retry', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const item1Call = deferred<Record<string, unknown>>()
    mocks.executeSavedQuery
      .mockImplementationOnce(() => item1Call.promise)
      .mockResolvedValueOnce({
        saved_query_id: 'sq-pg',
        connection_id: 'pg-conn-1',
        status: 'connection_unavailable',
        sql: 'SELECT COUNT(*) AS order_cnt FROM public.orders',
        validation: null,
        result: null,
        execution_latency_ms: null,
        error_code: 'CONNECTION_NOT_FOUND',
        error_message: 'The analytics connection no longer exists or is unauthorized.',
      })
      .mockResolvedValueOnce({
        saved_query_id: 'sq-pg',
        connection_id: 'pg-conn-1',
        status: 'completed',
        sql: 'SELECT COUNT(*) AS order_cnt FROM public.orders',
        validation: null,
        result: { columns: ['order_cnt'], rows: [[5000]], returned_row_count: 1, truncated: false },
        execution_latency_ms: 42,
        error_code: null,
        error_message: null,
      })

    mocks.refreshDashboard.mockResolvedValue({
      dashboard_id: 'd-exec',
      items: [
        {
          item_id: 'item-1',
          visualization_id: 'viz-1',
          status: 'completed',
          result: { columns: ['cnt'], rows: [[60]], returned_row_count: 1, truncated: false },
          execution_latency_ms: 8,
          error_code: null,
          error_message: null,
        },
        {
          item_id: 'item-2',
          visualization_id: 'viz-2',
          status: 'completed',
          result: { columns: ['order_cnt'], rows: [[5001]], returned_row_count: 1, truncated: false },
          execution_latency_ms: 55,
          error_code: null,
          error_message: null,
        },
      ],
    })

    window.history.replaceState({}, '', '/app/dashboards?id=d-exec')
    renderDashboards()

    const [widget1, widget2] = await screen.findAllByRole('article')
    // Start Widget 1 execution — only Widget 1 enters loading; Widget 2 stays idle.
    await user.click(within(widget1).getByRole('button', { name: 'Execute chart' }))
    expect(within(widget1).getByTestId('widget-loading-item-1')).toBeInTheDocument()
    expect(within(widget2).queryByTestId('widget-loading-item-2')).not.toBeInTheDocument()
    expect(within(widget1).getByRole('button', { name: 'Refresh Customer Count' })).toBeDisabled()
    expect(mocks.executeSavedQuery).toHaveBeenCalledTimes(1)
    expect(mocks.executeSavedQuery).toHaveBeenCalledWith('sq-demo')

    item1Call.resolve({
      saved_query_id: 'sq-demo',
      connection_id: 'demo',
      status: 'completed',
      sql: 'SELECT COUNT(*) AS cnt FROM Customer',
      validation: null,
      result: { columns: ['cnt'], rows: [[59]], returned_row_count: 1, truncated: false },
      execution_latency_ms: 12,
      error_code: null,
      error_message: null,
    })
    expect(await within(widget1).findByText('59')).toBeInTheDocument()

    // Execute Widget 2 — connection unavailable error stays strictly inside Widget 2; Widget 1 keeps 59.
    await user.click(within(widget2).getByRole('button', { name: 'Refresh PG Orders' }))
    expect(await within(widget2).findByText('Connection unavailable')).toBeInTheDocument()
    expect(within(widget1).getByText('59')).toBeInTheDocument()
    expect(mocks.executeSavedQuery).toHaveBeenLastCalledWith('sq-pg')

    // Retry Widget 2 succeeds independently without re-running Widget 1.
    await user.click(within(widget2).getByRole('button', { name: /Retry/i }))
    expect(await within(widget2).findByText('5,000')).toBeInTheDocument()
    expect(within(widget1).getByText('59')).toBeInTheDocument()
    expect(mocks.executeSavedQuery).toHaveBeenCalledTimes(3)

    // Dashboard-level Refresh data still works for all widgets.
    await user.click(screen.getByRole('button', { name: 'Refresh data' }))
    await waitFor(() => expect(mocks.refreshDashboard).toHaveBeenCalledWith('d-exec'))
    expect(await within(widget1).findByText('60')).toBeInTheDocument()
    expect(await within(widget2).findByText('5,001')).toBeInTheDocument()
  })
})
