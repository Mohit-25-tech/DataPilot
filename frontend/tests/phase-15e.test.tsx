import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SavedQueries } from '@/components/saved-queries'
import { Dashboards } from '@/components/dashboards'
import type { SavedQueryRecord } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  savedQueries: vi.fn(),
  connections: vi.fn(),
  dashboards: vi.fn(),
  dashboard: vi.fn(),
  visualizations: vi.fn(),
  createSavedQuery: vi.fn(),
  createVisualization: vi.fn(),
  createDashboard: vi.fn(),
  addDashboardItem: vi.fn(),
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

const SAVED_QUERY: SavedQueryRecord = {
  id: 'sq-existing-1',
  title: 'Top countries revenue',
  description: 'Top 5 countries',
  question: 'Show top 5 countries by total invoice revenue',
  sql_text: 'SELECT Country, SUM(Total) AS rev FROM Invoice GROUP BY Country ORDER BY rev DESC LIMIT 5',
  connection_id: 'demo',
  created_at: '2026-12-27T00:00:00Z',
  updated_at: '2026-12-27T00:00:00Z',
}

function renderFresh(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState({}, '', '/')
  mocks.savedQueries.mockResolvedValue([SAVED_QUERY])
  mocks.connections.mockResolvedValue([
    {
      id: 'demo',
      name: 'Chinook Demo',
      db_type: 'sqlite',
      host: null,
      port: null,
      database_name: 'chinook',
      username: null,
      tls_mode: null,
      allowed_schemas: [],
      allowed_tables: [],
      credential_version: 0,
      last_status: 'connected',
      last_tested_at: null,
      is_demo: true,
    },
  ])
  mocks.dashboards.mockResolvedValue([
    {
      id: 'd-exec',
      title: 'Executive Overview',
      description: 'Core metrics',
      item_count: 0,
      created_at: '2026-12-27T00:00:00Z',
      updated_at: '2026-12-27T00:00:00Z',
    },
  ])
  mocks.dashboard.mockResolvedValue({
    id: 'd-exec',
    title: 'Executive Overview',
    description: 'Core metrics',
    item_count: 0,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
    items: [],
  })
  mocks.visualizations.mockResolvedValue([
    {
      id: 'viz-lib-1',
      saved_query_id: SAVED_QUERY.id,
      title: SAVED_QUERY.title,
      chart_type: 'bar',
      config: {},
      created_at: '2026-12-27T00:00:00Z',
      updated_at: '2026-12-27T00:00:00Z',
    },
  ])
  mocks.createVisualization.mockResolvedValue({
    id: 'viz-new-1',
    saved_query_id: SAVED_QUERY.id,
    title: SAVED_QUERY.title,
    chart_type: 'bar',
    config: {},
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  })
  mocks.createDashboard.mockResolvedValue({
    id: 'd-new-1',
    title: 'Sales Board',
    description: null,
    item_count: 0,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  })
  mocks.addDashboardItem.mockResolvedValue({
    id: 'd-exec',
    title: 'Executive Overview',
    description: 'Core metrics',
    item_count: 1,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
    items: [],
  })
})

describe('Phase 15E Saved Queries shared Save Visualization dialog', () => {
  it('saves standalone to library without creating any dashboard and stays discoverable on Dashboards', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const first = renderFresh(<SavedQueries />)

    expect(await screen.findByText(SAVED_QUERY.title)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save chart' }))
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByRole('button', { name: 'Library only' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(within(dialog).getByRole('button', { name: 'Save visualization' }))

    await waitFor(() => expect(mocks.createVisualization).toHaveBeenCalledWith(expect.objectContaining({
      saved_query_id: SAVED_QUERY.id,
      title: SAVED_QUERY.title,
      chart_type: 'bar',
    })))
    expect(mocks.createSavedQuery).not.toHaveBeenCalled()
    expect(mocks.createDashboard).not.toHaveBeenCalled()
    expect(mocks.addDashboardItem).not.toHaveBeenCalled()
    first.unmount()

    // Standalone library visualization is selectable from Dashboards -> Add chart.
    window.history.replaceState({}, '', '/app/dashboards?id=d-exec')
    renderFresh(<Dashboards />)
    expect(await screen.findByText('Executive Overview')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Add chart' })[0])
    await user.click(await screen.findByRole('combobox', { name: 'Select visualization' }))
    expect(await screen.findByRole('option', { name: /Top countries revenue/i })).toBeInTheDocument()
  })

  it('attaches directly to an existing dashboard without duplicating saved queries', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    renderFresh(<SavedQueries />)

    expect(await screen.findByText(SAVED_QUERY.title)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save chart' }))
    const dialog = await screen.findByRole('dialog')

    await user.click(within(dialog).getByRole('button', { name: 'Existing dashboard' }))
    await user.click(await within(dialog).findByRole('combobox', { name: 'Select dashboard' }))
    await user.click(await screen.findByRole('option', { name: 'Executive Overview' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save & add to dashboard' }))

    await waitFor(() => expect(mocks.addDashboardItem).toHaveBeenCalledWith('d-exec', {
      visualization_id: 'viz-new-1',
      width: 'half',
    }))
    expect(mocks.createSavedQuery).not.toHaveBeenCalled()
    expect(mocks.createDashboard).not.toHaveBeenCalled()
    expect(await screen.findByText(/added to “Executive Overview”/i)).toBeInTheDocument()
  })

  it('creates a new dashboard directly and avoids duplicate resources on retry', { timeout: 15000 }, async () => {
    const user = userEvent.setup({ delay: null })
    const { ApiError } = await import('@/lib/api')
    mocks.addDashboardItem
      .mockRejectedValueOnce(new ApiError('Attach temporarily failed.', 503))
      .mockResolvedValueOnce({
        id: 'd-new-1',
        title: 'Sales Board',
        description: null,
        item_count: 1,
        created_at: '2026-12-27T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
        items: [],
      })

    renderFresh(<SavedQueries />)
    expect(await screen.findByText(SAVED_QUERY.title)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save chart' }))
    const dialog = await screen.findByRole('dialog')

    await user.click(within(dialog).getByRole('button', { name: 'New dashboard' }))
    await user.type(within(dialog).getByLabelText('Dashboard title'), 'Sales Board')
    await user.click(within(dialog).getByRole('button', { name: 'Create & save chart' }))

    expect(await within(dialog).findByText('Attach temporarily failed.')).toBeInTheDocument()
    expect(mocks.createSavedQuery).not.toHaveBeenCalled()
    expect(mocks.createVisualization).toHaveBeenCalledTimes(1)
    expect(mocks.createDashboard).toHaveBeenCalledTimes(1)

    await user.click(within(dialog).getByRole('button', { name: 'Create & save chart' }))
    await waitFor(() => expect(mocks.addDashboardItem).toHaveBeenCalledTimes(2))
    expect(mocks.createVisualization).toHaveBeenCalledTimes(1)
    expect(mocks.createDashboard).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/new dashboard “Sales Board”/i)).toBeInTheDocument()
  })
})
