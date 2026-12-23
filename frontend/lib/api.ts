import type { AccountProfile, AgentResponse, DatabaseHealth, MetricsSummary, SchemaResponse, TablesResponse, EvaluationSummary } from './types'

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message) }
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    const response = await fetch(path, { ...options, signal: controller.signal, cache: 'no-store' })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      if (path.endsWith('/agent/ask') && data?.agent && typeof data?.status === 'string') return data as T
      const detail = data?.detail
      const code = typeof detail?.code === 'string' ? detail.code : undefined
      const message = typeof detail?.message === 'string'
        ? detail.message
        : typeof detail === 'string'
          ? detail
          : response.status === 503
            ? 'Backend service is unavailable.'
            : `Request failed (${response.status}).`
      throw new ApiError(message, response.status, code)
    }
    return data as T
  } catch (error) {
    if (controller.signal.aborted && !options.signal?.aborted) throw new ApiError('The request timed out. Please retry.', 408, 'CLIENT_TIMEOUT')
    if (options.signal?.aborted) throw new DOMException('Request cancelled', 'AbortError')
    if (error instanceof ApiError) throw error
    throw new ApiError('Could not reach the backend. Check that it is running.', 0, 'CONNECTION_FAILED')
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abort)
  }
}

export const api = {
  health: (signal?: AbortSignal) => request<{ status: string }>('/api/backend/health', { signal }),
  account: (signal?: AbortSignal) => request<AccountProfile>('/api/backend/api/v1/account/me', { signal }),
  updateTheme: (theme: 'dark' | 'light') => request<{ theme: 'dark' | 'light' }>('/api/backend/api/v1/account/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) }),
  databaseHealth: (signal?: AbortSignal) => request<DatabaseHealth>('/api/backend/api/v1/database/health', { signal }),
  tables: (signal?: AbortSignal) => request<TablesResponse>('/api/backend/api/v1/database/tables', { signal }),
  schema: (signal?: AbortSignal) => request<SchemaResponse>('/api/backend/api/v1/database/schema', { signal }),
  ask: (question: string, signal?: AbortSignal) => request<AgentResponse>('/api/backend/api/v1/agent/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }), signal }, 100000),
  metrics: (signal?: AbortSignal) => request<MetricsSummary>('/api/dashboard/metrics', { signal }),
  evaluation: (signal?: AbortSignal) => request<EvaluationSummary>('/api/dashboard/evaluation', { signal }),
}
