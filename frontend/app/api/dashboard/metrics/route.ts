import { NextResponse } from 'next/server'
import { authenticatedSession } from '@/lib/supabase/server'

export const runtime = 'nodejs'

function sumMetrics(source: string, metric: string, filter?: (labels: string) => boolean) {
  let total = 0
  let found = false
  for (const line of source.split('\n')) {
    if (!line.startsWith(metric + '{') && !line.startsWith(metric + ' ')) continue
    const match = line.slice(metric.length).match(/^(?:\{([^}]*)\})?\s+([\d.eE+-]+)$/)
    if (!match || (filter && !filter(match[1] || ''))) continue
    const value = Number(match[2])
    if (Number.isFinite(value)) { total += value; found = true }
  }
  return found ? total : null
}

function histogramQuantile(source: string, metricBucket: string, quantile: number): number | null {
  const buckets = new Map<number, number>()
  for (const line of source.split('\n')) {
    if (!line.startsWith(metricBucket + '{')) continue
    const match = line.slice(metricBucket.length).match(/^\{([^}]*)\}\s+([\d.eE+-]+)$/)
    if (!match) continue
    const leMatch = match[1].match(/(?:^|,)\s*le="([^"]+)"/)
    if (!leMatch) continue
    const bound = leMatch[1] === '+Inf' ? Infinity : Number(leMatch[1])
    const count = Number(match[2])
    if (!Number.isFinite(count) || Number.isNaN(bound)) continue
    buckets.set(bound, (buckets.get(bound) || 0) + count)
  }
  const sorted = [...buckets.entries()].sort((a, b) => a[0] - b[0])
  const total = sorted.find(([bound]) => bound === Infinity)?.[1] || 0
  if (!sorted.length || total <= 0) return null
  const target = total * quantile
  let prevBound = 0
  let prevCount = 0
  for (const [bound, count] of sorted) {
    if (count >= target) {
      if (!Number.isFinite(bound)) return null
      const width = bound - prevBound
      const bucketCount = count - prevCount
      if (bucketCount <= 0) return bound * 1000
      return (prevBound + width * ((target - prevCount) / bucketCount)) * 1000
    }
    prevBound = bound
    prevCount = count
  }
  return null
}

function parseAgentOutcomes(source: string): Record<string, number> {
  const outcomes: Record<string, number> = {}
  const statuses = [
    'completed',
    'clarification_required',
    'unsupported',
    'cannot_answer',
    'rejected',
    'failed',
    'timeout',
    'budget_exceeded',
  ]
  for (const status of statuses) {
    const count = sumMetrics(source, 'datapilot_agent_results_total', labels => labels.includes(`status="${status}"`))
    if (count != null && count > 0) outcomes[status] = count
  }
  return outcomes
}

export function parseMetrics(source: string) {
  const requests = sumMetrics(source, 'datapilot_api_requests_total') || 0
  const successful = sumMetrics(source, 'datapilot_api_requests_total', labels => labels.includes('status="2xx"')) || 0
  const latencySum = sumMetrics(source, 'datapilot_api_duration_seconds_sum')
  const latencyCount = sumMetrics(source, 'datapilot_api_duration_seconds_count')
  const mcpLatencySum = sumMetrics(source, 'datapilot_mcp_duration_seconds_sum')
  const mcpLatencyCount = sumMetrics(source, 'datapilot_mcp_duration_seconds_count')
  const providerRequests = ['gemini', 'openai', 'groq'].map(provider => ({ provider, count: sumMetrics(source, 'datapilot_llm_requests_total', labels => labels.includes(`provider="${provider}"`)) || 0 }))
  const sqlGuardrailRejections = sumMetrics(source, 'datapilot_sql_rejections_total') || 0
  const intentPolicyRejections = sumMetrics(source, 'datapilot_intent_rejections_total') || 0
  return {
    apiRequests: requests,
    apiSuccessRate: requests ? successful / requests : null,
    averageLatencyMs: latencySum != null && latencyCount ? latencySum / latencyCount * 1000 : null,
    p95LatencyMs: histogramQuantile(source, 'datapilot_api_duration_seconds_bucket', 0.95),
    providerRequests,
    inputTokens: sumMetrics(source, 'datapilot_llm_tokens_total', labels => labels.includes('direction="input"')),
    outputTokens: sumMetrics(source, 'datapilot_llm_tokens_total', labels => labels.includes('direction="output"')),
    estimatedCostUsd: sumMetrics(source, 'datapilot_llm_estimated_cost_usd_total'),
    fallbacks: sumMetrics(source, 'datapilot_llm_fallbacks_total') || 0,
    llmFailures: sumMetrics(source, 'datapilot_llm_failures_total') || 0,
    guardrailRejections: sqlGuardrailRejections + intentPolicyRejections,
    sqlGuardrailRejections,
    intentPolicyRejections,
    mcpCalls: sumMetrics(source, 'datapilot_mcp_calls_total') || 0,
    mcpAverageLatencyMs: mcpLatencySum != null && mcpLatencyCount ? mcpLatencySum / mcpLatencyCount * 1000 : null,
    sqlTimeouts: sumMetrics(source, 'datapilot_sql_timeouts_total') || 0,
    agentOutcomes: parseAgentOutcomes(source),
    cacheStats: {
      planHits: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="query_plan"') && labels.includes('outcome="hit"')) || 0,
      planMisses: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="query_plan"') && labels.includes('outcome="miss"')) || 0,
      planCoalesced: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="query_plan"') && labels.includes('outcome="coalesced"')) || 0,
      planStaleRejected: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="query_plan"') && labels.includes('outcome="stale_rejected"')) || 0,
      schemaHits: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="schema"') && labels.includes('outcome="hit"')) || 0,
      schemaMisses: sumMetrics(source, 'datapilot_cache_events_total', labels => labels.includes('cache="schema"') && labels.includes('outcome="miss"')) || 0,
      llmCallsSkipped: sumMetrics(source, 'datapilot_llm_calls_skipped_total') || 0,
    },
    uptimeScope: 'Since backend process start',
  }
}

export async function GET() {
  const session = await authenticatedSession()
  if (!session) return NextResponse.json({ detail: { message: 'Authentication required.' } }, { status: 401 })
  if (session.isRecovery) {
    return NextResponse.json(
      { detail: { message: 'Complete password reset before accessing metrics.' } },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const base = process.env.BACKEND_URL || 'http://127.0.0.1:8000'
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/metrics`, {
      headers: process.env.BACKEND_METRICS_TOKEN ? { Authorization: `Bearer ${process.env.BACKEND_METRICS_TOKEN}` } : undefined,
      signal: AbortSignal.timeout(5000), cache: 'no-store',
    })
    if (!response.ok) throw new Error('Unavailable')
    const source = await response.text()
    if (source.length > 2_000_000) throw new Error('Too large')
    return NextResponse.json(parseMetrics(source), { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ detail: { message: 'Operational metrics are unavailable.' } }, { status: 503 })
  }
}
