import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers, useHistory } from '@/components/providers'
import { Overview } from '@/components/overview'
import { ResultChart } from '@/components/query-results'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { Inspector } from '@/components/inspector'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentResponse, QueryRows } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  databaseHealth: vi.fn(),
  tables: vi.fn(),
  history: vi.fn(),
  savedQueries: vi.fn(),
  dashboards: vi.fn(),
  createSavedQuery: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))
vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { ...actual.api, ...mocks } }
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Phase 13C.2 Overview, SQL viewer, high-cardinality chart, and Inspector', () => {
  it('hides Rows column on Overview when all tables have null row_count and deep-links to Explorer', async () => {
    mocks.databaseHealth.mockResolvedValue({ status: 'ok', database_type: 'postgresql', available: true })
    mocks.tables.mockResolvedValue({
      database: { database_type: 'postgresql', database_name: 'analytics', connection_status: 'connected', table_count: 1 },
      tables: [{ name: 'events', column_count: 8, row_count: null }],
    })
    mocks.history.mockResolvedValue({ items: [], total: 0, limit: 5, offset: 0 })
    mocks.savedQueries.mockRejectedValue(new Error('offline'))
    mocks.dashboards.mockResolvedValue([])

    render(<TooltipProvider><Providers><Overview /></Providers></TooltipProvider>)
    expect(await screen.findByText('events')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Rows' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Inspect' })).toHaveAttribute('href', '/app/explorer?table=events')
    expect(screen.getByText('Unavailable')).toBeInTheDocument()
    expect(screen.getByText('No queries yet')).toBeInTheDocument()
  })

  it('SqlCodeBlock supports line wrapping toggle, expand dialog, and preserves verbatim SQL on copy', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const rawSql = 'SELECT Name, COUNT(*) AS cnt FROM Artist GROUP BY Name ORDER BY cnt DESC LIMIT 10'
    render(<SqlCodeBlock sql={rawSql} label="Validated SQL" dialect="sqlite" validated />)

    const wrapBtn = screen.getByRole('button', { name: 'Enable SQL line wrapping' })
    expect(wrapBtn).toHaveAttribute('aria-pressed', 'false')
    await user.click(wrapBtn)
    expect(screen.getByRole('button', { name: 'Disable SQL line wrapping' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'Expand SQL viewer' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Copy original SQL' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(rawSql))
  })

  it('discloses high-cardinality chart subset without silently truncating rows', async () => {
    const user = userEvent.setup()
    const many: QueryRows = {
      columns: ['artist', 'albums'],
      rows: Array.from({ length: 45 }, (_, i) => [`Artist ${i + 1}`, 45 - i]),
      returned_row_count: 45,
      truncated: false,
    }
    render(<ResultChart kind="horizontal_bar" result={many} />)
    expect(screen.getByText(/Showing first 20 of 45 returned categories/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show all 45' }))
    expect(screen.getByText(/Showing all 45 returned categories/i)).toBeInTheDocument()
  })

  it('Inspector notes overlapping provider durations and supports ?req= deep-linking', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/app/inspector?req=run-1')
    const baseRun = (id: string, question: string): AgentResponse => ({
      request_id: id,
      status: 'completed',
      question,
      intent: 'analytical_query',
      answer: 'Done.',
      sql: 'SELECT 1',
      validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
      result: { columns: ['v'], rows: [[1]], returned_row_count: 1, truncated: false },
      agent: { retry_count: 0, tool_call_count: 1, trace: [] },
      metrics: {
        total_latency_ms: 100,
        input_tokens: 10,
        output_tokens: 5,
        model_identifier: 'test',
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
      },
    })

    function Seed() {
      const { add } = useHistory()
      return <button type="button" onClick={() => { add(baseRun('run-1', 'First query')); add(baseRun('run-2', 'Second query')) }}>Seed</button>
    }

    render(<Providers><Seed /><Inspector /></Providers>)
    await user.click(screen.getByRole('button', { name: 'Seed' }))
    expect(screen.getByText(/Provider durations overlap with parent agent nodes/i)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /First query/i })).toHaveAttribute('aria-selected', 'true')
    window.history.replaceState({}, '', '/')
  })
})
