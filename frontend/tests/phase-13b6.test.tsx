import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Providers, useHistory } from '@/components/providers'
import { Inspector } from '@/components/inspector'
import { Observability } from '@/components/observability'
import { getMonitoringUrls, safeHttpUrl } from '@/lib/monitoring-config'
import { Evaluation } from '@/components/evaluation'
import { Settings } from '@/components/settings'
import type { AgentResponse } from '@/lib/types'

const mocks = vi.hoisted(() => ({
  metrics: vi.fn(),
  evaluation: vi.fn(),
  health: vi.fn(),
  databaseHealth: vi.fn(),
  account: vi.fn(),
  connections: vi.fn(),
  updateTheme: vi.fn(),
  updatePreferences: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) {
      super(message)
    }
  },
  api: mocks,
}))

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function SeedRuns({ runs }: { runs: AgentResponse[] }) {
  const { add } = useHistory()
  return (
    <button type="button" onClick={() => runs.forEach(run => add(run))}>
      Seed runs
    </button>
  )
}

const VALID_RUN: AgentResponse = {
  request_id: 'req-ok-1',
  status: 'completed',
  question: 'How many customers are in each country?',
  intent: 'analytical_query',
  answer: 'USA has 13 customers.',
  sql: 'SELECT Country, COUNT(*) FROM Customer GROUP BY Country',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 2 },
  result: { columns: ['Country', 'cnt'], rows: [['USA', 13]], returned_row_count: 1, truncated: false },
  agent: {
    retry_count: 0,
    tool_call_count: 2,
    trace: [
      {
        node: 'validate_sql',
        tool: 'validate_sql',
        status: 'completed',
        duration_ms: 12.5,
        retry_attempt: 0,
        code: null,
        route: 'execute',
      },
    ],
  },
  metrics: {
    total_latency_ms: 1850,
    input_tokens: 120,
    output_tokens: 45,
    model_identifier: 'openai/gpt-oss-120b',
    provider_attempts: [
      {
        task: 'sql_generation',
        provider: 'groq',
        model: 'openai/gpt-oss-120b',
        status: 'completed',
        latency_ms: 620,
        input_tokens: 120,
        output_tokens: 45,
        estimated_cost_usd: null,
        reason: null,
      },
    ],
    fallback_count: 0,
    estimated_cost_usd: null,
  },
}

const REJECTED_RUN: AgentResponse = {
  request_id: 'req-bad-2',
  status: 'rejected',
  question: 'Drop the Customer table',
  intent: 'analytical_query',
  answer: 'Blocked by policy.',
  sql: 'DROP TABLE Customer',
  validation: {
    allowed: false,
    policy_version: 'v1',
    violations: [{ code: 'FORBIDDEN_OPERATION', message: 'DDL statements are not permitted.' }],
    validation_latency_ms: 1,
  },
  result: null,
  agent: {
    retry_count: 0,
    tool_call_count: 1,
    trace: [
      {
        node: 'validate_sql',
        tool: 'validate_sql',
        status: 'failed',
        duration_ms: 1.5,
        retry_attempt: 0,
        code: 'FORBIDDEN_OPERATION',
        route: 'reject',
      },
    ],
  },
  metrics: {
    total_latency_ms: 120,
    input_tokens: null,
    output_tokens: null,
    model_identifier: null,
    provider_attempts: [],
    fallback_count: 0,
    estimated_cost_usd: null,
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.health.mockResolvedValue({ status: 'ok' })
  mocks.databaseHealth.mockResolvedValue({ status: 'connected', database_type: 'sqlite', available: true })
  mocks.account.mockResolvedValue({
    id: 'u-1',
    email: 'analyst@example.com',
    display_name: 'Analyst',
    theme: 'dark',
    preferred_connection_id: 'demo',
    default_chart_type: 'auto',
  })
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
  mocks.updateTheme.mockResolvedValue({ theme: 'light' })
  mocks.updatePreferences.mockResolvedValue({ theme: 'dark', preferred_connection_id: 'demo', default_chart_type: 'table' })
})

describe('Phase 13B.6 operations and settings pages', () => {
  it('Inspector renders empty state, expands timeline stages, and never labels rejected SQL as validated', async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <SeedRuns runs={[VALID_RUN, REJECTED_RUN]} />
        <Inspector />
      </Providers>,
    )
    expect(screen.getByText('No agent run to inspect')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Seed runs' }))
    expect(screen.getByText('Execution timeline')).toBeInTheDocument()
    // Latest added (REJECTED_RUN) is selected first because add() prepends
    expect(screen.getByText('Rejected SQL')).toBeInTheDocument()
    expect(screen.queryByText('Validated SQL')).not.toBeInTheDocument()
    expect(screen.getByText('DDL statements are not permitted.')).toBeInTheDocument()

    const stageButton = screen.getByRole('button', { name: /validate sql/i })
    expect(stageButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(stageButton)
    expect(stageButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByText('1.5 ms').length).toBeGreaterThanOrEqual(2)

    await user.click(screen.getByRole('option', { name: /How many customers/i }))
    expect(screen.getByText('Validated SQL')).toBeInTheDocument()
    expect(screen.getByText('groq')).toBeInTheDocument()
  })

  it('Observability keeps missing values as Unavailable and shows Retry on error', async () => {
    mocks.metrics.mockResolvedValueOnce({
      apiRequests: 14,
      apiSuccessRate: null,
      averageLatencyMs: 420,
      providerRequests: [],
      inputTokens: null,
      outputTokens: 320,
      estimatedCostUsd: null,
      fallbacks: 1,
      guardrailRejections: 2,
      mcpCalls: 18,
      mcpAverageLatencyMs: null,
      sqlTimeouts: 0,
      uptimeScope: 'Current process',
    })
    renderWithQuery(<Observability />)
    expect(await screen.findByText('14')).toBeInTheDocument()
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(4)
    expect(screen.getByText(/No LLM provider attempts recorded yet/i)).toBeInTheDocument()
    expect(screen.getAllByText('Not configured')).toHaveLength(2)

    mocks.metrics.mockRejectedValueOnce(new Error('offline'))
    renderWithQuery(<Observability />)
    expect(await screen.findByText('Operational metrics unavailable')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('Evaluation distinguishes mocked vs live reports and shows empty state when unconfigured', async () => {
    mocks.evaluation.mockResolvedValueOnce({
      measurement: 'mocked',
      mode: 'deterministic',
      dataset_version: 1,
      overall: { result_correctness: 0.9, security_rejection_accuracy: 1, sql_repair_success_rate: 0.5, p95_latency_ms: 850, cases: 20 },
      categories: { aggregation: { result_correctness: 0.9, cases: 10 } },
      providers: { groq: { cases: 10 }, gemini: { cases: 10 } },
    })
    renderWithQuery(<Evaluation />)
    expect(await screen.findByText('Mocked workflow results')).toBeInTheDocument()
    expect(screen.getByText(/Mocked runs are never presented as provider performance/i)).toBeInTheDocument()

    mocks.evaluation.mockResolvedValueOnce({
      measurement: 'live',
      mode: 'live_provider',
      dataset_version: 2,
      overall: { result_correctness: 0.95, security_rejection_accuracy: 1, sql_repair_success_rate: null, p95_latency_ms: 4200, cases: 12 },
      categories: {},
      providers: {
        groq: { cases: 12, result_correctness: 0.92, average_latency_ms: 2100, fallback_count: 1, estimated_cost_per_success_usd: null },
        gemini: { cases: 12, result_correctness: 0.95, average_latency_ms: 3400, fallback_count: 0, estimated_cost_per_success_usd: '0.004' },
      },
    })
    renderWithQuery(<Evaluation />)
    expect(await screen.findByText('Live provider results')).toBeInTheDocument()
    expect(screen.getByText('2,100 ms')).toBeInTheDocument()
    expect(screen.getByText('$0.004')).toBeInTheDocument()

    mocks.evaluation.mockRejectedValueOnce(new Error('missing'))
    renderWithQuery(<Evaluation />)
    expect(await screen.findByText('No benchmark report configured')).toBeInTheDocument()
  })

  it('Settings toggles theme and handles preference save failure explicitly', async () => {
    const user = userEvent.setup()
    mocks.updatePreferences.mockRejectedValueOnce(new Error('network error'))
    render(<Providers><Settings /></Providers>)

    await user.click(await screen.findByRole('button', { name: /Light/i }))
    await waitFor(() => expect(mocks.updateTheme).toHaveBeenCalledWith('light'))

    const chartTrigger = await screen.findByLabelText('Default chart type')
    await user.click(chartTrigger)
    await user.click(await screen.findByRole('option', { name: /table/i }))
    expect(await screen.findByRole('status')).toHaveTextContent('Could not save preferences right now.')
  })

  it('resolves runtime monitoring URLs with validation and legacy NEXT_PUBLIC fallback', async () => {
    // Missing -> null
    expect(getMonitoringUrls({})).toEqual({ grafanaUrl: null, langfuseUrl: null })

    // Primary non-prefixed keys take precedence
    expect(
      getMonitoringUrls({
        LANGFUSE_URL: 'https://cloud.langfuse.com',
        GRAFANA_URL: 'http://localhost:3000',
        NEXT_PUBLIC_LANGFUSE_URL: 'https://legacy.example.com',
      }),
    ).toEqual({
      langfuseUrl: 'https://cloud.langfuse.com/',
      grafanaUrl: 'http://localhost:3000/',
    })

    // Backward compatibility with legacy NEXT_PUBLIC_* runtime vars
    expect(
      getMonitoringUrls({
        NEXT_PUBLIC_LANGFUSE_URL: 'https://us.cloud.langfuse.com',
        NEXT_PUBLIC_GRAFANA_URL: 'https://grafana.example.com',
      }),
    ).toEqual({
      langfuseUrl: 'https://us.cloud.langfuse.com/',
      grafanaUrl: 'https://grafana.example.com/',
    })

    // Non-HTTP(S) and malformed values rejected without falling back from explicit invalid primary
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('ftp://example.com')).toBeNull()
    expect(safeHttpUrl('/relative/path')).toBeNull()
    expect(safeHttpUrl('   ')).toBeNull()
    expect(
      getMonitoringUrls({
        LANGFUSE_URL: 'javascript:alert(1)',
        NEXT_PUBLIC_LANGFUSE_URL: 'https://cloud.langfuse.com',
      }).langfuseUrl,
    ).toBeNull()

    // Observability renders Configured links when runtime props are passed
    mocks.metrics.mockResolvedValueOnce({
      apiRequests: 1,
      apiSuccessRate: 1,
      averageLatencyMs: 50,
      providerRequests: [],
      inputTokens: 10,
      outputTokens: 5,
      estimatedCostUsd: null,
      fallbacks: 0,
      guardrailRejections: 0,
      mcpCalls: 1,
      mcpAverageLatencyMs: 10,
      sqlTimeouts: 0,
      uptimeScope: 'Current process',
    })
    renderWithQuery(
      <Observability
        langfuseUrl="https://cloud.langfuse.com/"
        grafanaUrl="https://grafana.example.com/"
      />,
    )
    expect(await screen.findAllByText('Configured')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Open Langfuse traces' })).toHaveAttribute('href', 'https://cloud.langfuse.com/')
    expect(screen.getByRole('link', { name: 'Open Grafana dashboards' })).toHaveAttribute('href', 'https://grafana.example.com/')
  })
})
