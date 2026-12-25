import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Providers, useHistory } from '@/components/providers'
import { Workspace } from '@/components/workspace'
import { Inspector } from '@/components/inspector'
import type { AgentResponse } from '@/lib/types'

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { ask }, ApiError: class extends Error {} }))
vi.mock('next/link', () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }))

const base: AgentResponse = {
  request_id: 'request-1', status: 'completed', question: 'How many artists?', intent: 'analytical_query', answer: 'The result is 42.', sql: 'SELECT COUNT(*) FROM Artist',
  validation: { allowed: true, policy_version: 'v1', violations: [], validation_latency_ms: 1 },
  result: { columns: ['count'], rows: [[42]], returned_row_count: 1, truncated: false },
  agent: { retry_count: 1, tool_call_count: 5, trace: [{ node: 'validate_sql', tool: 'validate_sql', status: 'completed', duration_ms: 5, retry_attempt: 0, code: null, route: 'execute' }] },
  metrics: { total_latency_ms: 250, input_tokens: 40, output_tokens: 10, model_identifier: 'test-model', fallback_count: 1, estimated_cost_usd: '0.002', provider_attempts: [
    { task: 'sql', provider: 'gemini', model: 'test-model-a', status: 'failed', latency_ms: 40, input_tokens: null, output_tokens: null, estimated_cost_usd: null, reason: 'timeout' },
    { task: 'sql', provider: 'openai', model: 'test-model', status: 'completed', latency_ms: 60, input_tokens: 40, output_tokens: 10, estimated_cost_usd: '0.002', reason: null },
  ] },
}

beforeEach(() => { ask.mockReset() })
afterEach(() => { vi.clearAllMocks() })

describe('AI workspace', () => {
  it('submits a real agent request and renders answer, SQL, validation, results and fallback', async () => {
    ask.mockResolvedValue(base)
    render(<Providers><Workspace /></Providers>)
    await userEvent.type(screen.getByLabelText('Ask an analytics question'), base.question)
    await userEvent.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(ask).toHaveBeenCalledWith(base.question, expect.any(AbortSignal), 'demo', expect.any(String))
    expect(await screen.findByText(base.answer)).toBeInTheDocument()
    expect(screen.getByText('Validated SQL')).toBeInTheDocument()
    expect(screen.getByText('Approved')).toBeInTheDocument()
    expect(screen.getByText('1 fallback')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Query results' })).toBeInTheDocument()
  })

  it('shows security rejection and never invents result rows', async () => {
    ask.mockResolvedValue({ ...base, request_id: 'rejected', status: 'rejected', answer: 'The proposed SQL was rejected by the security policy.', sql: null, result: null, validation: { ...base.validation!, allowed: false, violations: [{ code: 'FORBIDDEN_OPERATION', message: 'Blocked' }] } })
    render(<Providers><Workspace /></Providers>)
    await userEvent.type(screen.getByLabelText('Ask an analytics question'), 'Delete data')
    await userEvent.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(await screen.findByText(/SQL blocked by policy: FORBIDDEN_OPERATION/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Query results' })).not.toBeInTheDocument()
  })

  it('shows pending and allows cancellation', async () => {
    ask.mockImplementation(() => new Promise(() => {}))
    render(<Providers><Workspace /></Providers>)
    await userEvent.type(screen.getByLabelText('Ask an analytics question'), 'Count tracks')
    await userEvent.click(screen.getByRole('button', { name: 'Ask DataPilot' }))
    expect(screen.getByText(/Waiting for the agent response/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(ask.mock.calls[0][1].aborted).toBe(true))
  })
})

function SeedHistory() { const { add } = useHistory(); return <button onClick={() => add(base)}>Seed</button> }

it('visualizes sanitized agent nodes and provider fallback', async () => {
  render(<Providers><SeedHistory /><Inspector /></Providers>)
  await userEvent.click(screen.getByRole('button', { name: 'Seed' }))
  expect(screen.getByText('Execution timeline')).toBeInTheDocument()
  expect(screen.getByText('validate sql')).toBeInTheDocument()
  expect(screen.getAllByText(/timeout/).length).toBeGreaterThan(0)
  expect(screen.getByText('openai', { exact: false })).toBeInTheDocument()
})
