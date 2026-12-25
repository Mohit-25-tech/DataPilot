import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { Inspector } from '@/components/inspector'
import type { AgentResponse } from '@/lib/types'

const mockHistory: AgentResponse[] = []

vi.mock('@/components/providers', () => ({
  useHistory: () => ({ history: mockHistory, add: vi.fn(), clear: vi.fn() }),
  useActiveConnection: () => ({ activeConnectionId: 'demo', setActiveConnectionId: vi.fn() }),
}))

describe('Phase 13F.2 cached model and cost labelling', () => {
  it('shows Not required for model on a verified zero-LLM cached hit', () => {
    mockHistory.length = 0
    mockHistory.push({
      request_id: 'req-cache-1',
      status: 'completed',
      question: 'How many customers are there?',
      intent: 'analytical_query',
      answer: 'There are 59 customers in the database.',
      sql: 'SELECT COUNT(*) AS customer_count FROM Customer',
      validation: {
        allowed: true,
        policy_version: 'sqlite-analytics-v1',
        violations: [],
        validation_latency_ms: 3.2,
      },
      result: {
        columns: ['customer_count'],
        rows: [[59]],
        returned_row_count: 1,
        truncated: false,
      },
      agent: { retry_count: 0, tool_call_count: 2, trace: [] },
      metrics: {
        total_latency_ms: 154,
        input_tokens: null,
        output_tokens: null,
        model_identifier: null,
        provider_attempts: [],
        fallback_count: 0,
        estimated_cost_usd: null,
        cache_status: 'plan_hit',
        cache_type: 'query_plan',
        skipped_llm_calls: 2,
        db_acquire_ms: 0.4,
        schema_cache_hit: true,
      },
    })

    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <Inspector />
      </QueryClientProvider>,
    )

    expect(screen.getByText('Not required')).toBeInTheDocument()
    expect(screen.getByText('Hit (fresh execution)')).toBeInTheDocument()
  })

  it('keeps Unavailable for model when an uncached request did not report a model', () => {
    mockHistory.length = 0
    mockHistory.push({
      request_id: 'req-miss-1',
      status: 'failed',
      question: 'How many orders?',
      intent: 'analytical_query',
      answer: 'The agent could not complete this request.',
      sql: null,
      validation: null,
      result: null,
      agent: { retry_count: 0, tool_call_count: 0, trace: [] },
      metrics: {
        total_latency_ms: 500,
        input_tokens: null,
        output_tokens: null,
        model_identifier: null,
        provider_attempts: [
          {
            task: 'intent',
            provider: 'groq',
            model: 'openai/gpt-oss-120b',
            status: 'failed',
            latency_ms: 400,
            input_tokens: null,
            output_tokens: null,
            estimated_cost_usd: null,
            reason: 'provider_error',
          },
        ],
        fallback_count: 0,
        estimated_cost_usd: null,
        cache_status: 'miss',
        cache_type: null,
        skipped_llm_calls: 0,
      },
    })

    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <Inspector />
      </QueryClientProvider>,
    )

    expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(1)
  })
})
