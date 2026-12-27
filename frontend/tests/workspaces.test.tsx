import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Providers } from '@/components/providers'
import { QueryHistory } from '@/components/query-history'
import { SavedQueries } from '@/components/saved-queries'
import { Dashboards } from '@/components/dashboards'
import { Settings } from '@/components/settings'

const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  history: vi.fn(),
  deleteHistoryItem: vi.fn(),
  clearHistory: vi.fn(),
  savedQueries: vi.fn(),
  createSavedQuery: vi.fn(),
  updateSavedQuery: vi.fn(),
  deleteSavedQuery: vi.fn(),
  executeSavedQuery: vi.fn(),
  visualizations: vi.fn(),
  createVisualization: vi.fn(),
  dashboards: vi.fn(),
  dashboard: vi.fn(),
  createDashboard: vi.fn(),
  updateDashboard: vi.fn(),
  deleteDashboard: vi.fn(),
  addDashboardItem: vi.fn(),
  reorderDashboardItems: vi.fn(),
  removeDashboardItem: vi.fn(),
  refreshDashboard: vi.fn(),
  health: vi.fn(),
  databaseHealth: vi.fn(),
  account: vi.fn(),
  updateTheme: vi.fn(),
  updatePreferences: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message) }
  },
  api: mocks,
}))

const DEMO_CONN = {
  id: 'demo', name: 'Chinook Demo', db_type: 'sqlite' as const, host: null, port: null,
  database_name: 'chinook', username: null, tls_mode: null, allowed_schemas: [],
  allowed_tables: [], credential_version: 0, last_status: 'connected' as const,
  last_tested_at: null, is_demo: true,
}

const HISTORY_ITEM = {
  id: 'h-1', question: 'How many customers?', sql_text: 'SELECT COUNT(*) FROM Customer',
  connection_id: 'demo', connection_name: 'Chinook Demo', status: 'completed',
  duration_ms: 14, row_count: 1, error_category: null, created_at: '2026-12-23T10:00:00Z',
}

const SAVED_QUERY = {
  id: 'q-1', title: 'Customer Count', description: 'Total customers',
  question: 'How many customers?', sql_text: 'SELECT COUNT(*) FROM Customer',
  connection_id: 'demo', created_at: '2026-12-23T10:00:00Z', updated_at: '2026-12-23T10:00:00Z',
}

const DASH = {
  id: 'd-1', title: 'Executive KPIs', description: 'Core stats', item_count: 1,
  created_at: '2026-12-23T10:00:00Z', updated_at: '2026-12-23T10:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.connections.mockResolvedValue([DEMO_CONN])
  mocks.history.mockResolvedValue({ items: [HISTORY_ITEM], total: 1, limit: 15, offset: 0 })
  mocks.deleteHistoryItem.mockResolvedValue(undefined)
  mocks.clearHistory.mockResolvedValue(undefined)
  mocks.savedQueries.mockResolvedValue([SAVED_QUERY])
  mocks.createSavedQuery.mockResolvedValue(SAVED_QUERY)
  mocks.updateSavedQuery.mockResolvedValue(SAVED_QUERY)
  mocks.deleteSavedQuery.mockResolvedValue(undefined)
  mocks.executeSavedQuery.mockResolvedValue({
    saved_query_id: 'q-1', connection_id: 'demo', status: 'completed',
    sql: SAVED_QUERY.sql_text, validation: null,
    result: { columns: ['cnt'], rows: [[59]], returned_row_count: 1, truncated: false },
    execution_latency_ms: 5, error_code: null, error_message: null,
  })
  mocks.visualizations.mockResolvedValue([{
    id: 'v-1', saved_query_id: 'q-1', title: 'Customer KPI', chart_type: 'kpi',
    config: {}, created_at: '2026-12-23T10:00:00Z', updated_at: '2026-12-23T10:00:00Z',
  }])
  mocks.createVisualization.mockResolvedValue({})
  mocks.dashboards.mockResolvedValue([DASH])
  mocks.dashboard.mockResolvedValue({
    ...DASH,
    items: [{
      id: 'i-1', dashboard_id: 'd-1', visualization_id: 'v-1', position: 0, width: 'half',
      visualization_title: 'Customer KPI', chart_type: 'kpi', config: {},
      saved_query_id: 'q-1', question: 'How many customers?',
      sql_text: 'SELECT COUNT(*) FROM Customer', connection_id: 'demo',
    }],
  })
  mocks.createDashboard.mockResolvedValue(DASH)
  mocks.refreshDashboard.mockResolvedValue({
    dashboard_id: 'd-1',
    items: [{
      item_id: 'i-1', visualization_id: 'v-1', status: 'completed',
      result: { columns: ['cnt'], rows: [[59]], returned_row_count: 1, truncated: false },
      execution_latency_ms: 4, error_code: null, error_message: null,
    }],
  })
  mocks.health.mockResolvedValue({ status: 'ok' })
  mocks.databaseHealth.mockResolvedValue({ status: 'connected', database_type: 'sqlite', available: true })
  mocks.account.mockResolvedValue({ id: 'u-1', email: 'a@example.com', display_name: null, theme: 'dark', preferred_connection_id: 'demo', default_chart_type: 'auto' })
  mocks.updatePreferences.mockResolvedValue({ theme: 'dark', preferred_connection_id: 'demo', default_chart_type: 'bar' })
})

it('loads query history, saves a query, and deletes an entry', async () => {
  render(<Providers><QueryHistory /></Providers>)
  expect(await screen.findByText('How many customers?')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalled())
  expect(await screen.findByRole('status')).toHaveTextContent('Saved Queries library')
  fireEvent.click(screen.getByRole('button', { name: 'Delete history item h-1' }))
  await waitFor(() => expect(mocks.deleteHistoryItem).toHaveBeenCalledWith('h-1'))
})

it('does not save failed or unvalidated SQL when saving from query history', async () => {
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const fresh = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  mocks.history.mockResolvedValue({
    items: [{
      ...HISTORY_ITEM,
      id: 'h-fail',
      status: 'rejected',
      sql_text: 'DELETE FROM Customer',
      error_category: 'FORBIDDEN_OPERATION',
    }],
    total: 1, limit: 15, offset: 0,
  })
  render(<QueryClientProvider client={fresh}><QueryHistory /></QueryClientProvider>)
  expect(await screen.findByText('FORBIDDEN_OPERATION')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(mocks.createSavedQuery).toHaveBeenCalledWith(expect.objectContaining({
    question: 'How many customers?',
    sql_text: null,
    connection_id: 'demo',
  })))
})

it('executes and saves visualizations from saved queries', async () => {
  render(<Providers><SavedQueries /></Providers>)
  expect(await screen.findByText('Customer Count')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Run' }))
  await waitFor(() => expect(mocks.executeSavedQuery).toHaveBeenCalledWith('q-1'))
  expect(await screen.findByText('59')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Save chart' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save visualization' }))
  await waitFor(() => expect(mocks.createVisualization).toHaveBeenCalled())
})

it('opens a personal dashboard and refreshes chart data', async () => {
  render(<Providers><Dashboards /></Providers>)
  expect(await screen.findByText('Executive KPIs')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Open dashboard' }))
  expect(await screen.findByText('Customer KPI')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh data' }))
  await waitFor(() => expect(mocks.refreshDashboard).toHaveBeenCalledWith('d-1'))
  expect(await screen.findByText('59')).toBeInTheDocument()
})

it('persists workspace default chart preference in settings', async () => {
  const userEvent = (await import('@testing-library/user-event')).default
  const user = userEvent.setup()
  render(<Providers><Settings /></Providers>)
  const trigger = await screen.findByLabelText('Default chart type')
  await user.click(trigger)
  const barOption = await screen.findByRole('option', { name: /bar/i })
  await user.click(barOption)
  await waitFor(() => expect(mocks.updatePreferences).toHaveBeenCalledWith({ default_chart_type: 'bar' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Preferences saved')
})
