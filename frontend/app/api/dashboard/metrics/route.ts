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

export function parseMetrics(source: string) {
  const requests = sumMetrics(source, 'datapilot_api_requests_total') || 0
  const successful = sumMetrics(source, 'datapilot_api_requests_total', labels => labels.includes('status="2xx"')) || 0
  const latencySum = sumMetrics(source, 'datapilot_api_duration_seconds_sum')
  const latencyCount = sumMetrics(source, 'datapilot_api_duration_seconds_count')
  const mcpLatencySum = sumMetrics(source, 'datapilot_mcp_duration_seconds_sum')
  const mcpLatencyCount = sumMetrics(source, 'datapilot_mcp_duration_seconds_count')
  const providerRequests = ['gemini', 'openai', 'groq'].map(provider => ({ provider, count: sumMetrics(source, 'datapilot_llm_requests_total', labels => labels.includes(`provider="${provider}"`)) || 0 }))
  return {
    apiRequests: requests,
    apiSuccessRate: requests ? successful / requests : null,
    averageLatencyMs: latencySum != null && latencyCount ? latencySum / latencyCount * 1000 : null,
    providerRequests,
    inputTokens: sumMetrics(source, 'datapilot_llm_tokens_total', labels => labels.includes('direction="input"')),
    outputTokens: sumMetrics(source, 'datapilot_llm_tokens_total', labels => labels.includes('direction="output"')),
    estimatedCostUsd: sumMetrics(source, 'datapilot_llm_estimated_cost_usd_total'),
    fallbacks: sumMetrics(source, 'datapilot_llm_fallbacks_total') || 0,
    guardrailRejections: sumMetrics(source, 'datapilot_sql_rejections_total') || 0,
    mcpCalls: sumMetrics(source, 'datapilot_mcp_calls_total') || 0,
    mcpAverageLatencyMs: mcpLatencySum != null && mcpLatencyCount ? mcpLatencySum / mcpLatencyCount * 1000 : null,
    sqlTimeouts: sumMetrics(source, 'datapilot_sql_timeouts_total') || 0,
    uptimeScope: 'Since backend process start',
  }
}

export async function GET() {
  if (!await authenticatedSession()) return NextResponse.json({ detail: { message: 'Authentication required.' } }, { status: 401 })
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
