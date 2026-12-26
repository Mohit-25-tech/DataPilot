import { expect, it } from 'vitest'
import { parseMetrics } from '@/app/api/dashboard/metrics/route'

it('parses only bounded, approved counters into operational totals', () => {
  const text = [
    'datapilot_api_requests_total{route="/health",status="2xx"} 9',
    'datapilot_api_requests_total{route="/api",status="5xx"} 1',
    'datapilot_api_duration_seconds_sum{route="/health"} 2',
    'datapilot_api_duration_seconds_count{route="/health"} 10',
    'datapilot_llm_requests_total{provider="openai",task="sql"} 3',
    'datapilot_llm_tokens_total{direction="input",provider="openai"} 100',
    'datapilot_llm_estimated_cost_usd_total{provider="openai"} 0.02',
    'datapilot_sql_rejections_total{code="FORBIDDEN_OPERATION"} 2',
    'datapilot_mcp_duration_seconds_sum{tool="get_schema"} 0.5',
    'datapilot_mcp_duration_seconds_count{tool="get_schema"} 2',
  ].join('\n')
  const value = parseMetrics(text)
  expect(value.apiRequests).toBe(10)
  expect(value.apiSuccessRate).toBe(0.9)
  expect(value.averageLatencyMs).toBe(200)
  expect(value.providerRequests.find(item => item.provider === 'openai')?.count).toBe(3)
  expect(value.inputTokens).toBe(100)
  expect(value.outputTokens).toBeNull()
  expect(value.guardrailRejections).toBe(2)
  expect(value.sqlGuardrailRejections).toBe(2)
  expect(value.intentPolicyRejections).toBe(0)
  expect(value.mcpAverageLatencyMs).toBe(250)
})

it('sums disjoint SQL and intent-stage policy rejections without double counting', () => {
  const text = [
    'datapilot_sql_rejections_total{code="FORBIDDEN_OPERATION"} 2',
    'datapilot_intent_rejections_total{code="WRITE_REQUEST_BLOCKED"} 1',
    'datapilot_agent_results_total{status="rejected"} 3',
  ].join('\n')
  const value = parseMetrics(text)
  expect(value.sqlGuardrailRejections).toBe(2)
  expect(value.intentPolicyRejections).toBe(1)
  expect(value.guardrailRejections).toBe(3)
})

it('computes p95 latency from histogram buckets, parses agent outcomes, and keeps missing cost null', () => {
  const text = [
    'datapilot_api_requests_total{route="/api/v1/agent/ask",status="2xx"} 10',
    'datapilot_api_duration_seconds_bucket{route="/api",le="0.5"} 5',
    'datapilot_api_duration_seconds_bucket{route="/api",le="1.0"} 9',
    'datapilot_api_duration_seconds_bucket{route="/api",le="5.0"} 10',
    'datapilot_api_duration_seconds_bucket{route="/api",le="+Inf"} 10',
    'datapilot_llm_failures_total{provider="groq",task="intent",reason="timeout"} 2',
    'datapilot_agent_results_total{status="completed"} 7',
    'datapilot_agent_results_total{status="unsupported"} 2',
    'datapilot_agent_results_total{status="rejected"} 1',
  ].join('\n')
  const value = parseMetrics(text)
  expect(value.estimatedCostUsd).toBeNull()
  expect(value.p95LatencyMs).toBeCloseTo(3000, 1)
  expect(value.llmFailures).toBe(2)
  expect(value.agentOutcomes).toEqual({ completed: 7, unsupported: 2, rejected: 1 })
})

it('parses bounded cache hit/miss and skipped LLM call counters', () => {
  const text = [
    'datapilot_cache_events_total{cache="query_plan",outcome="hit"} 4',
    'datapilot_cache_events_total{cache="query_plan",outcome="miss"} 2',
    'datapilot_cache_events_total{cache="query_plan",outcome="coalesced"} 1',
    'datapilot_cache_events_total{cache="query_plan",outcome="stale_rejected"} 1',
    'datapilot_cache_events_total{cache="schema",outcome="hit"} 9',
    'datapilot_cache_events_total{cache="schema",outcome="miss"} 3',
    'datapilot_llm_calls_skipped_total{cache="query_plan"} 10',
  ].join('\n')
  const value = parseMetrics(text)
  expect(value.cacheStats).toEqual({
    planHits: 4,
    planMisses: 2,
    planCoalesced: 1,
    planStaleRejected: 1,
    schemaHits: 9,
    schemaMisses: 3,
    llmCallsSkipped: 10,
  })
})
