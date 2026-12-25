import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Providers, useActiveConnection } from '@/components/providers'
import { SavedQueries } from '@/components/saved-queries'
import { Dashboards } from '@/components/dashboards'
import { Workspace } from '@/components/workspace'
import type { AgentResponse } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  savedQueries: vi.fn(),
  createSavedQuery: vi.fn(),
  updateSavedQuery: vi.fn(),
  deleteSavedQuery: vi.fn(),
  executeSavedQuery: vi.fn(),
  visualizations: vi.fn(),
  createVisualization: vi.fn(),
  dashboards: vi.fn(),
  dashboard: vi.fn(),
  addDashboardItem: vi.fn(),
  refreshDashboard: vi.fn(),
  tables: vi.fn(),
  account: vi.fn(),
  ask: vi.fn(),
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
  id: 'demo', name: 'Chinook Demo', db_type: 'sqlite' as const, host: null, port: null,
  database_name: 'chinook', username: null, tls_mode: null, allowed_schemas: [],
  allowed_tables: [], credential_version: 0, last_status: 'connected' as const,
  last_tested_at: null, is_demo: true,
}

const COMPLETED_AGENT: AgentResponse = {
  request_id: 'req-ok-1',
  status: 'completed',
  question: 'How many customers are in each country?',
  intent: 'analytical_query',
  answer: 'USA leads with 13 customers.',
  sql: 'SELECT Country, COUNT(*) AS cnt FROM Customer GROUP BY Country ORDER BY cnt DESC',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: { columns: ['Country', 'cnt'], rows: [['USA', 13], ['Canada', 8]], returned_row_count: 2, truncated: false },
  agent: { retry_count: 0, tool_call_count: 3, trace: [] },
  metrics: {
    total_latency_ms: 2100,
    input_tokens: 100,
    output_tokens: 40,
    model_identifier: 'test-model',
    provider_attempts: [],
    fallback_count: 0,
    estimated_cost_usd: null,
  },
}

function renderFresh(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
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
    id: 'u-1', email: 'a@example.com', display_name: null, theme: 'dark',
    preferred_connection_id: 'demo', default_chart_type: 'auto',
  })
  mocks.createSavedQuery.mockResolvedValue({
    id: 'sq-new', title: 'Customer query', description: null,
    question: COMPLETED_AGENT.question, sql_text: COMPLETED_AGENT.sql,
    connection_id: 'demo', created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z',
  })
  mocks.createVisualization.mockResolvedValue({
    id: 'v-1', saved_query_id: 'sq-new', title: 'Customer query', chart_type: 'bar',
    config: {}, created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z',
  })
})

describe('Phase 13D.1 Core Functional Stabilization', () => {
  it('explains disabled Run/Save chart on question-only saved queries and links to AI Workspace', async () => {
    mocks.savedQueries.mockResolvedValue([
      {
        id: 'sq-nosql',
        title: 'Customer query',
        description: null,
        question: 'How many customers are in each country?',
        sql_text: null,
        connection_id: 'demo',
        created_at: '2026-12-25T07:00:00Z',
        updated_at: '2026-12-25T07:00:00Z',
      },
      {
        id: 'sq-ws',
        title: 'Whitespace SQL',
        description: null,
        question: 'Count albums',
        sql_text: '   ',
        connection_id: 'demo',
        created_at: '2026-12-25T07:00:00Z',
        updated_at: '2026-12-25T07:00:00Z',
      },
    ])

    renderFresh(<SavedQueries />)
    expect(await screen.findByText('Customer query')).toBeInTheDocument()
    const runButtons = screen.getAllByRole('button', { name: 'Run' })
    const chartButtons = screen.getAllByRole('button', { name: 'Save chart' })
    expect(runButtons[0]).toBeDisabled()
    expect(runButtons[1]).toBeDisabled()
    expect(chartButtons[0]).toBeDisabled()
    expect(chartButtons[1]).toBeDisabled()
    expect(screen.getAllByText('Question only')).toHaveLength(2)
    expect(screen.getAllByText(/Run and Save chart require validated SQL/i)).toHaveLength(2)
    const wsLinks = screen.getAllByRole('link', { name: /Ask in Workspace/i })
    expect(wsLinks[0]).toHaveAttribute(
      'href',
      '/app/workspace?q=How%20many%20customers%20are%20in%20each%20country%3F',
    )
  })

  it('disables Save chart after a rejected saved query run and warns when connection is missing', async () => {
    const user = userEvent.setup()
    mocks.savedQueries.mockResolvedValue([
      {
        id: 'sq-rej',
        title: 'Blocked query',
        description: null,
        question: 'Select restricted',
        sql_text: 'SELECT * FROM Restricted',
        connection_id: 'demo',
        created_at: '2026-12-25T07:00:00Z',
        updated_at: '2026-12-25T07:00:00Z',
      },
      {
        id: 'sq-gone',
        title: 'Deleted PG query',
        description: null,
        question: 'Count orders',
        sql_text: 'SELECT COUNT(*) FROM orders',
        connection_id: 'deleted-pg-id',
        created_at: '2026-12-25T07:00:00Z',
        updated_at: '2026-12-25T07:00:00Z',
      },
    ])
    mocks.executeSavedQuery.mockResolvedValue({
      saved_query_id: 'sq-rej',
      connection_id: 'demo',
      status: 'rejected',
      sql: 'SELECT * FROM Restricted',
      validation: null,
      result: null,
      execution_latency_ms: 2,
      error_code: 'RESTRICTED_TABLE',
      error_message: 'Saved SQL was blocked by current security guardrails.',
    })

    renderFresh(<SavedQueries />)
    expect(await screen.findByText('Deleted PG query')).toBeInTheDocument()
    expect(screen.getByText(/referenced database connection is unavailable/i)).toBeInTheDocument()
    const runButtons = screen.getAllByRole('button', { name: 'Run' })
    const chartButtons = screen.getAllByRole('button', { name: 'Save chart' })
    expect(runButtons[1]).toBeDisabled()
    expect(chartButtons[1]).toBeDisabled()

    await user.click(runButtons[0])
    const alerts = await screen.findAllByRole('alert')
    expect(alerts.some(el => /blocked by current security guardrails/i.test(el.textContent || ''))).toBe(true)
    expect(chartButtons[0]).toBeDisabled()
  })

  it('shows actionable empty state in Add chart dialog when no visualizations exist, and supports add + reload persistence', async () => {
    const user = userEvent.setup()
    mocks.dashboards.mockResolvedValue([
      { id: 'd-cust', title: 'Customer Distribution', description: null, item_count: 0, created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z' },
    ])
    mocks.dashboard.mockResolvedValue({
      id: 'd-cust', title: 'Customer Distribution', description: null, item_count: 0,
      created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z', items: [],
    })
    mocks.visualizations.mockResolvedValue([])

    const first = renderFresh(<Dashboards />)
    await user.click(await screen.findByRole('button', { name: 'Open dashboard' }))
    expect(window.location.search).toBe('?id=d-cust')
    await user.click(screen.getAllByRole('button', { name: 'Add chart' })[0])
    expect(await screen.findByText('No saved visualizations yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open AI Workspace' })).toHaveAttribute('href', '/app/workspace')
    expect(screen.getByRole('link', { name: 'Go to Saved Queries' })).toHaveAttribute('href', '/app/saved')
    const submitButtons = screen.getAllByRole('button', { name: 'Add chart' })
    expect(submitButtons[submitButtons.length - 1]).toBeDisabled()
    first.unmount()

    // Reloading with ?id=d-cust opens the same dashboard and lets users add a saved chart.
    mocks.visualizations.mockResolvedValue([
      {
        id: 'v-1', saved_query_id: 'sq-1', title: 'Customers by country', chart_type: 'bar',
        config: {}, created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z',
      },
    ])
    mocks.addDashboardItem.mockResolvedValue({
      id: 'd-cust', title: 'Customer Distribution', description: null, item_count: 1,
      created_at: '2026-12-25T07:00:00Z', updated_at: '2026-12-25T07:00:00Z',
      items: [{
        id: 'i-1', dashboard_id: 'd-cust', visualization_id: 'v-1', position: 0, width: 'half',
        visualization_title: 'Customers by country', chart_type: 'bar', config: {},
        saved_query_id: 'sq-1', question: 'How many customers are in each country?',
        sql_text: 'SELECT Country, COUNT(*) FROM Customer GROUP BY Country', connection_id: 'demo',
      }],
    })
    renderFresh(<Dashboards />)
    expect(await screen.findByText('Customer Distribution')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Add chart' })[0])
    await user.click(await screen.findByRole('combobox', { name: 'Select visualization' }))
    await user.click(await screen.findByRole('option', { name: /Customers by country/i }))
    const dialogButtons = screen.getAllByRole('button', { name: 'Add chart' })
    await user.click(dialogButtons[dialogButtons.length - 1])
    await waitFor(() => expect(mocks.addDashboardItem).toHaveBeenCalledWith('d-cust', { visualization_id: 'v-1', width: 'half' }))
  })

  it('normalizes multiline Shift+Enter input, avoids retry on 422 validation errors, preserves previous results, and keeps original connection_id', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const { ApiError } = await import('@/lib/api')
    mocks.ask
      .mockResolvedValueOnce(COMPLETED_AGENT)
      .mockRejectedValueOnce(new ApiError('Question contains an invalid control character.', 422, 'VALIDATION_ERROR'))

    function SwitchConnectionButton() {
      const { setActiveConnectionId } = useActiveConnection()
      return <button type="button" onClick={() => setActiveConnectionId('pg-conn-2')}>Switch DB</button>
    }

    render(
      <Providers>
        <SwitchConnectionButton />
        <Workspace />
      </Providers>,
    )

    // Submit a multiline question (Shift+Enter) and verify normalization.
    const composer = screen.getByLabelText('Ask an analytics question')
    await user.click(composer)
    await user.type(composer, 'How many customers{Shift>}{Enter}{/Shift}are in each country?')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    await waitFor(() => expect(mocks.ask).toHaveBeenCalledWith(
      'How many customers are in each country?',
      expect.any(AbortSignal),
      'demo',
      expect.any(String),
    ))
    expect(await screen.findByText(COMPLETED_AGENT.answer)).toBeInTheDocument()

    // Trigger a 422 validation error and verify safe message, no Retry button, and previous result labeling.
    await user.type(composer, 'Invalid query attempt')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText('Invalid request')).toBeInTheDocument()
    expect(screen.getByText('Question contains an invalid control character.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Retry/i })).not.toBeInTheDocument()
    expect(screen.getByText(/Showing results from the previous completed query/i)).toBeInTheDocument()
    expect(screen.getByText(/Previous query actions:/i)).toBeInTheDocument()
    expect(composer).toHaveValue('Invalid query attempt')

    // Save query records the original 'demo' connection; switching DB clears session history for isolation.
    await user.click(screen.getByRole('button', { name: 'Save query' }))
    await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalledWith(expect.objectContaining({
      question: COMPLETED_AGENT.question,
      sql_text: COMPLETED_AGENT.sql,
      connection_id: 'demo',
    })))
    await user.click(screen.getByRole('button', { name: 'Switch DB' }))
    expect(screen.queryByRole('button', { name: 'Save query' })).not.toBeInTheDocument()
  })
})
