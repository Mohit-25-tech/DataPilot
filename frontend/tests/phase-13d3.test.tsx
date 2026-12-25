import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Inspector } from '@/components/inspector'
import { Observability } from '@/components/observability'
import { Settings } from '@/components/settings'
import { Providers, useHistory } from '@/components/providers'
import type { AgentResponse } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  metrics: vi.fn(),
  health: vi.fn(),
  databaseHealth: vi.fn(),
  account: vi.fn(),
  connections: vi.fn(),
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))
vi.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  api: mocks,
}))

const TRACE_RUN: AgentResponse = {
  request_id: 'req-trace-1',
  status: 'completed',
  question: 'How many customers?',
  intent: 'analytical_query',
  answer: 'There are 59 customers in the database.',
  sql: 'SELECT COUNT(*) FROM Customer',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: { columns: ['cnt'], rows: [[59]], returned_row_count: 1, truncated: false },
  agent: {
    retry_count: 0,
    tool_call_count: 5,
    trace: [
      { node: 'validate_input', tool: null, status: 'completed', duration_ms: 1, retry_attempt: 0, code: null, route: 'continue' },
      { node: 'classify_intent', tool: null, status: 'completed', duration_ms: 500, retry_attempt: 0, code: null, route: 'discover' },
      { node: 'generate_sql', tool: 'generate_sql', status: 'completed', duration_ms: 900, retry_attempt: 0, code: null, route: 'validate' },
      { node: 'finalize_response', tool: null, status: 'completed', duration_ms: 1, retry_attempt: 0, code: null, route: 'done' },
      { node: 'llm_attempt', tool: 'groq', status: 'completed', duration_ms: 480, retry_attempt: 0, code: null, route: 'intent' },
      { node: 'llm_attempt', tool: 'groq', status: 'completed', duration_ms: 850, retry_attempt: 0, code: null, route: 'sql' },
    ],
  },
  metrics: {
    total_latency_ms: 1450,
    input_tokens: 400,
    output_tokens: 120,
    model_identifier: 'openai/gpt-oss-120b',
    fallback_count: 0,
    estimated_cost_usd: null,
    provider_attempts: [
      { task: 'intent', provider: 'groq', model: 'openai/gpt-oss-120b', status: 'completed', latency_ms: 480, input_tokens: 100, output_tokens: 30, estimated_cost_usd: null, reason: null },
      { task: 'sql', provider: 'groq', model: 'openai/gpt-oss-120b', status: 'completed', latency_ms: 850, input_tokens: 300, output_tokens: 90, estimated_cost_usd: null, reason: null },
    ],
  },
}

function renderFresh(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Phase 13D.3 Operations & Reliability', () => {
  it('DP-010: keeps Execution timeline stage-only and nests matching LLM attempts inside parent stages', async () => {
    const user = userEvent.setup()
    function Seed() {
      const { add } = useHistory()
      return <button type="button" onClick={() => add(TRACE_RUN)}>Seed</button>
    }
    render(<Providers><Seed /><Inspector /></Providers>)
    await user.click(screen.getByRole('button', { name: 'Seed' }))

    // Raw appended llm_attempt node rows are NOT shown as top-level timeline stages.
    expect(screen.queryByRole('button', { name: /^llm attempt\b/i })).not.toBeInTheDocument()
    const intentBtn = screen.getByRole('button', { name: /classify intent/i })
    await user.click(intentBtn)
    expect(screen.getByText('Nested LLM attempts')).toBeInTheDocument()
    expect(screen.getByText(/Overlapping duration inside parent stage/i)).toBeInTheDocument()
    expect(screen.getByText(/groq \(intent\)/i)).toBeInTheDocument()
  })

  it('DP-011: displays analytical outcomes distinct from HTTP 2xx, P95 estimate, and Unavailable cost', async () => {
    mocks.metrics.mockResolvedValue({
      apiRequests: 119,
      apiSuccessRate: 0.975,
      averageLatencyMs: 850,
      p95LatencyMs: 3100,
      providerRequests: [{ provider: 'groq', count: 24 }],
      inputTokens: 20000,
      outputTokens: 4655,
      estimatedCostUsd: null,
      fallbacks: 1,
      llmFailures: 2,
      guardrailRejections: 3,
      mcpCalls: 70,
      mcpAverageLatencyMs: 42,
      sqlTimeouts: 0,
      agentOutcomes: { completed: 18, unsupported: 4, rejected: 2 },
      uptimeScope: 'Since backend process start',
    })
    renderFresh(<Observability />)
    expect(await screen.findByText('Analytical outcomes (distinct from HTTP 2xx)')).toBeInTheDocument()
    expect(screen.getByText(/P95 ~3,100 ms/i)).toBeInTheDocument()
    expect(screen.getByText('Unavailable')).toBeInTheDocument()
    expect(screen.getByText('Provider failures')).toBeInTheDocument()
    expect(screen.getByText('unsupported')).toBeInTheDocument()
  })

  it('DP-013: resolves Settings database health promptly to Error instead of hanging on Checking', async () => {
    mocks.health.mockResolvedValue({ status: 'ok' })
    mocks.databaseHealth.mockRejectedValue(new Error('timeout'))
    mocks.account.mockResolvedValue({ id: 'u-1', email: 'a@example.com', display_name: null, theme: 'dark', preferred_connection_id: 'demo', default_chart_type: 'auto' })
    mocks.connections.mockResolvedValue([{ id: 'demo', name: 'Chinook Demo', db_type: 'sqlite', is_demo: true }])

    renderFresh(<Settings />)
    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument())
    expect(screen.getByText(/Health check failed/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Check health/i })).toBeInTheDocument()
  })
})
