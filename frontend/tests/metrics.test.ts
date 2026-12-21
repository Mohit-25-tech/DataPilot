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
  expect(value.mcpAverageLatencyMs).toBe(250)
})
