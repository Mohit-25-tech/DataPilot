import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Dashboards } from '@/components/dashboards'
import { Explorer } from '@/components/explorer'
import { QueryHistory } from '@/components/query-history'
import { SavedQueries } from '@/components/saved-queries'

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
  dashboards: vi.fn(),
  dashboard: vi.fn(),
  refreshDashboard: vi.fn(),
  schema: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message) }
  },
  api: mocks,
}))

function renderWithFreshClient(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

const DEMO_CONN = {
  id: 'demo', name: 'Chinook Demo', db_type: 'sqlite' as const, host: null, port: null,
  database_name: 'chinook', username: null, tls_mode: null, allowed_schemas: [],
  allowed_tables: [], credential_version: 0, last_status: 'connected' as const,
  last_tested_at: null, is_demo: true,
}

describe('Phase 13B.5 Personal Workspace & Database Pages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.connections.mockResolvedValue([DEMO_CONN])
    mocks.history.mockResolvedValue({
      items: [
        {
          id: 'h-1',
          question: 'Revenue by country',
          sql_text: 'SELECT BillingCountry, SUM(Total) FROM Invoice GROUP BY BillingCountry',
          connection_id: 'demo',
          connection_name: 'Chinook Demo',
          status: 'completed',
          duration_ms: 120,
          row_count: 24,
          error_category: null,
          created_at: '2026-12-23T12:00:00Z',
        },
      ],
      total: 1,
      limit: 15,
      offset: 0,
    })
    mocks.clearHistory.mockResolvedValue(undefined)
    mocks.savedQueries.mockResolvedValue([
      {
        id: 'sq-1',
        title: 'Revenue Report',
        description: 'Sales by country',
        question: 'Total sales by country',
        sql_text: 'SELECT BillingCountry, SUM(Total) FROM Invoice GROUP BY BillingCountry',
        connection_id: 'demo',
        created_at: '2026-12-23T12:00:00Z',
        updated_at: '2026-12-23T12:00:00Z',
      },
    ])
    mocks.deleteSavedQuery.mockResolvedValue(undefined)
    mocks.visualizations.mockResolvedValue([])
    mocks.dashboards.mockResolvedValue([
      { id: 'd-1', title: 'Ops Board', description: 'Mixed widgets', item_count: 2, created_at: '2026-12-23T12:00:00Z', updated_at: '2026-12-23T12:00:00Z' },
    ])
    mocks.dashboard.mockResolvedValue({
      id: 'd-1',
      title: 'Ops Board',
      description: 'Mixed widgets',
      item_count: 2,
      created_at: '2026-12-23T12:00:00Z',
      updated_at: '2026-12-23T12:00:00Z',
      items: [
        { id: 'i-1', dashboard_id: 'd-1', visualization_id: 'v-1', position: 0, width: 'half', visualization_title: 'Customer Count', chart_type: 'kpi', config: {}, saved_query_id: 'sq-1', question: 'Count', sql_text: 'SELECT 59', connection_id: 'demo' },
        { id: 'i-2', dashboard_id: 'd-1', visualization_id: 'v-2', position: 1, width: 'half', visualization_title: 'Broken Widget', chart_type: 'kpi', config: {}, saved_query_id: 'sq-2', question: 'Broken', sql_text: 'SELECT bad', connection_id: 'deleted-conn' },
      ],
    })
    mocks.refreshDashboard.mockResolvedValue({
      dashboard_id: 'd-1',
      items: [
        { item_id: 'i-1', visualization_id: 'v-1', status: 'completed', result: { columns: ['cnt'], rows: [[59]], returned_row_count: 1, truncated: false }, execution_latency_ms: 8, error_code: null, error_message: null },
        { item_id: 'i-2', visualization_id: 'v-2', status: 'failed', result: null, execution_latency_ms: null, error_code: 'CONNECTION_NOT_FOUND', error_message: 'Connection was deleted.' },
      ],
    })
    mocks.schema.mockResolvedValue({
      database: { database_type: 'sqlite', database_name: 'Chinook', connection_status: 'connected', table_count: 2 },
      tables: [
        {
          name: 'Album',
          column_count: 2,
          row_count: 347,
          primary_key: ['AlbumId'],
          foreign_keys: [{ source_table: 'Album', source_column: 'ArtistId', referenced_table: 'Artist', referenced_column: 'ArtistId' }],
          columns: [
            { name: 'AlbumId', data_type: 'INTEGER', nullable: false, is_primary_key: true, default: null, foreign_key: null },
            { name: 'ArtistId', data_type: 'INTEGER', nullable: false, is_primary_key: false, default: null, foreign_key: 'Artist.ArtistId' },
          ],
        },
        {
          name: 'Artist',
          column_count: 2,
          row_count: 275,
          primary_key: ['ArtistId'],
          foreign_keys: [],
          columns: [
            { name: 'ArtistId', data_type: 'INTEGER', nullable: false, is_primary_key: true, default: null, foreign_key: null },
            { name: 'Name', data_type: 'TEXT', nullable: true, is_primary_key: false, default: null, foreign_key: null },
          ],
        },
      ],
      relationships: [{ source_table: 'Album', source_column: 'ArtistId', referenced_table: 'Artist', referenced_column: 'ArtistId' }],
    })
  })

  it('opens QueryHistory detail Sheet and confirms Clear history via ConfirmDialog', async () => {
    const user = userEvent.setup()
    renderWithFreshClient(<QueryHistory />)
    await user.click(await screen.findByText('Revenue by country'))
    expect(screen.getByText('Executed SQL')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Clear history' }))
    expect(screen.getByRole('alertdialog', { name: 'Clear all query history?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm clear all' }))
    await waitFor(() => expect(mocks.clearHistory).toHaveBeenCalledTimes(1))
  })

  it('filters SavedQueries client-side and confirms deletion via ConfirmDialog', async () => {
    const user = userEvent.setup()
    renderWithFreshClient(<SavedQueries />)
    expect(await screen.findByText('Revenue Report')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Search saved queries'), 'nonexistent')
    expect(screen.getByText('No matching saved queries')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByText('Revenue Report')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete Revenue Report' }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    await waitFor(() => expect(mocks.deleteSavedQuery).toHaveBeenCalledWith('sq-1'))
  })

  it('isolates partial widget failures during dashboard refresh', async () => {
    const user = userEvent.setup()
    renderWithFreshClient(<Dashboards />)
    await user.click(await screen.findByRole('button', { name: 'Open dashboard' }))
    expect(await screen.findByText('Customer Count')).toBeInTheDocument()
    expect(screen.getByText('Broken Widget')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Refresh data' }))
    expect(await screen.findByText('59')).toBeInTheDocument()
    expect(screen.getByText('Connection was deleted.')).toBeInTheDocument()
    expect(screen.getByText(/1 failed widget/i)).toBeInTheDocument()
  })

  it('switches Explorer tabs between Columns, Relationship map, and Relationships', async () => {
    const user = userEvent.setup()
    renderWithFreshClient(<Explorer />)
    expect(await screen.findByText('AlbumId')).toBeInTheDocument()
    expect(screen.getByText('PK')).toBeInTheDocument()
    expect(screen.getByText('FK → Artist.ArtistId')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Relationship map/i }))
    expect(screen.getByRole('img', { name: 'Authorized database relationship map' })).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /Relationships \(1\)/i }))
    expect(screen.getByText('Album.ArtistId')).toBeInTheDocument()
  })
})
