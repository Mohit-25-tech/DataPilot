import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers } from '@/components/providers'
import { Overview } from '@/components/overview'
import { Workspace } from '@/components/workspace'
import { TooltipProvider } from '@/components/ui/tooltip'
import { suggestionsForTables } from '@/lib/suggestions'
import { ApiError } from '@/lib/api'

const { mockAsk, mockTables, mockDbHealth, mockMetrics, mockHistory } = vi.hoisted(() => ({
  mockAsk: vi.fn(),
  mockTables: vi.fn(),
  mockDbHealth: vi.fn(),
  mockMetrics: vi.fn(),
  mockHistory: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))
vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      ...actual.api,
      ask: mockAsk,
      tables: mockTables,
      databaseHealth: mockDbHealth,
      metrics: mockMetrics,
      history: mockHistory,
    },
  }
})

describe('Phase 13B.4 Overview & AI Workspace regressions', () => {
  it('generates schema-aware starter questions for non-Chinook databases', () => {
    const prompts = suggestionsForTables(['orders', 'customers'])
    expect(prompts.join(' ')).not.toMatch(/genres|tracks|chinook/i)
    expect(prompts[0]).toContain('orders')
    expect(prompts[2]).toContain('customers')

    const chinook = suggestionsForTables(['Customer', 'Genre', 'Invoice', 'Track'])
    expect(chinook[0]).toContain('country')
  })

  it('renders Overview with persistent history, non-Chinook schema table, and honest unavailable metrics', async () => {
    mockDbHealth.mockResolvedValue({ status: 'ok', database_type: 'postgresql', available: true })
    mockTables.mockResolvedValue({
      database: { database_type: 'postgresql', database_name: 'warehouse', connection_status: 'connected', table_count: 2 },
      tables: [
        { name: 'orders', column_count: 6, row_count: 1200 },
        { name: 'regions', column_count: 3, row_count: null },
      ],
    })
    mockMetrics.mockResolvedValue({
      apiRequests: 14,
      apiSuccessRate: 1,
      averageLatencyMs: null,
      providerRequests: [],
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      fallbacks: 0,
      guardrailRejections: 2,
      mcpCalls: 5,
      mcpAverageLatencyMs: null,
      sqlTimeouts: 0,
      uptimeScope: 'Since start',
    })
    mockHistory.mockResolvedValue({
      items: [
        {
          id: 'h1',
          question: 'Total orders last week',
          sql_text: 'SELECT COUNT(*) FROM orders',
          connection_id: 'conn-1',
          connection_name: 'Warehouse',
          status: 'completed',
          duration_ms: 420,
          row_count: 1,
          error_category: null,
          created_at: '2026-12-23T12:00:00Z',
        },
      ],
      total: 1,
      limit: 5,
      offset: 0,
    })

    render(<TooltipProvider><Providers><Overview /></Providers></TooltipProvider>)
    expect(await screen.findByText('orders')).toBeInTheDocument()
    expect(screen.getByText('regions')).toBeInTheDocument()
    expect(screen.getByText('Persistent history')).toBeInTheDocument()
    expect(screen.getByText('Total orders last week')).toBeInTheDocument()
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('How many records are in orders?')).toBeInTheDocument()
  })

  it('toggles Workspace execution details panel and renders actionable error copy for rate limits', async () => {
    const user = userEvent.setup()
    mockTables.mockResolvedValue({
      database: { database_type: 'sqlite', database_name: 'chinook', connection_status: 'connected', table_count: 4 },
      tables: [
        { name: 'Customer', column_count: 5, row_count: 59 },
        { name: 'Genre', column_count: 2, row_count: 25 },
        { name: 'Invoice', column_count: 4, row_count: 412 },
        { name: 'Track', column_count: 4, row_count: 3503 },
      ],
    })
    mockAsk.mockRejectedValue(new ApiError('Rate limited', 429, 'LLM_RATE_LIMIT'))

    render(<Providers><Workspace /></Providers>)
    expect(screen.getByLabelText('Execution details')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hide details' }))
    expect(screen.queryByLabelText('Execution details')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Execution details' }))
    expect(screen.getByLabelText('Execution details')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Ask an analytics question'), 'Count customers')
    await user.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText('Rate limit reached')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })
})
