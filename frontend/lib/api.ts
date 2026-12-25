import type {
  AccountProfile,
  AgentResponse,
  ChartConfig,
  ConnectionCreateInput,
  ConnectionSummary,
  ConnectionTestInput,
  ConnectionTestResponse,
  ConnectionUpdateInput,
  DashboardDetail,
  DashboardRecord,
  DashboardRefreshResponse,
  DatabaseHealth,
  EvaluationSummary,
  MetricsSummary,
  PreferencesUpdateInput,
  QueryHistoryPage,
  SavedChartType,
  SavedQueryExecuteResponse,
  SavedQueryRecord,
  SchemaResponse,
  TablesResponse,
  VisualizationRecord,
} from './types'

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message) }
}

const SAFE_FIELD_LABELS: Record<string, string> = {
  question: 'Question',
  sql_text: 'SQL',
  title: 'Title',
  description: 'Description',
  connection_id: 'Connection',
  saved_query_id: 'Saved query',
  visualization_id: 'Visualization',
  chart_type: 'Chart type',
  theme: 'Theme',
  default_chart_type: 'Default chart type',
}

function formatValidationDetail(detail: unknown): string | null {
  if (!Array.isArray(detail) || !detail.length) return null
  const messages: string[] = []
  for (const item of detail.slice(0, 3)) {
    if (!item || typeof item !== 'object') continue
    const entry = item as { loc?: unknown; msg?: unknown }
    if (typeof entry.msg !== 'string' || !entry.msg.trim()) continue
    const cleaned = entry.msg.replace(/^Value error,\s*/i, '').trim()
    if (!cleaned || cleaned.length > 160) continue
    const loc = Array.isArray(entry.loc) ? entry.loc : []
    const lastField = [...loc].reverse().find(part => typeof part === 'string' && part !== 'body')
    const label = typeof lastField === 'string' ? SAFE_FIELD_LABELS[lastField] : undefined
    const formatted = label && !cleaned.toLowerCase().startsWith(label.toLowerCase())
      ? `${label}: ${cleaned}.`
      : cleaned.endsWith('.')
        ? cleaned
        : `${cleaned}.`
    if (!messages.includes(formatted)) messages.push(formatted)
  }
  return messages.length ? messages.join(' ') : null
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    const response = await fetch(path, { ...options, signal: controller.signal, cache: 'no-store' })
    if (response.status === 204) return undefined as T
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      if (path.endsWith('/agent/ask') && data?.agent && typeof data?.status === 'string') return data as T
      const detail = data?.detail
      const code = typeof detail?.code === 'string'
        ? detail.code
        : response.status === 422 && Array.isArray(detail)
          ? 'VALIDATION_ERROR'
          : undefined
      const validationMessage = response.status === 422 ? formatValidationDetail(detail) : null
      const message = typeof detail?.message === 'string'
        ? detail.message
        : typeof detail === 'string'
          ? detail
          : validationMessage
            ? validationMessage
            : response.status === 422
              ? 'Please review your input and try again.'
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

function withConnection(path: string, connectionId?: string) {
  if (!connectionId || connectionId === 'demo') return path
  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}connection_id=${encodeURIComponent(connectionId)}`
}

export const api = {
  health: (signal?: AbortSignal) => request<{ status: string }>('/api/backend/health', { signal }, 8000),
  account: (signal?: AbortSignal) => request<AccountProfile>('/api/backend/api/v1/account/me', { signal }),
  updateTheme: (theme: 'dark' | 'light') => request<{ theme: 'dark' | 'light' }>('/api/backend/api/v1/account/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme }) }),
  updatePreferences: (payload: PreferencesUpdateInput) => request<{ theme: 'dark' | 'light'; preferred_connection_id: string; default_chart_type: NonNullable<AccountProfile['default_chart_type']> }>('/api/backend/api/v1/account/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  history: (params: { limit?: number; offset?: number; q?: string; connection_id?: string; status?: string; date_from?: string; date_to?: string } = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams()
    if (params.limit != null) query.set('limit', String(params.limit))
    if (params.offset != null) query.set('offset', String(params.offset))
    if (params.q) query.set('q', params.q)
    if (params.connection_id) query.set('connection_id', params.connection_id)
    if (params.status) query.set('status', params.status)
    if (params.date_from) query.set('date_from', params.date_from)
    if (params.date_to) query.set('date_to', params.date_to)
    const suffix = query.toString() ? `?${query.toString()}` : ''
    return request<QueryHistoryPage>(`/api/backend/api/v1/workspace/history${suffix}`, { signal })
  },
  deleteHistoryItem: (id: string) => request<void>(`/api/backend/api/v1/workspace/history/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearHistory: () => request<void>('/api/backend/api/v1/workspace/history', { method: 'DELETE' }),
  savedQueries: (signal?: AbortSignal) => request<SavedQueryRecord[]>('/api/backend/api/v1/workspace/saved-queries', { signal }),
  createSavedQuery: (payload: { title: string; description?: string | null; question: string; sql_text?: string | null; connection_id: string }) => request<SavedQueryRecord>('/api/backend/api/v1/workspace/saved-queries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  updateSavedQuery: (id: string, payload: { title?: string; description?: string | null; question?: string; sql_text?: string | null; connection_id?: string }) => request<SavedQueryRecord>(`/api/backend/api/v1/workspace/saved-queries/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  deleteSavedQuery: (id: string) => request<void>(`/api/backend/api/v1/workspace/saved-queries/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  executeSavedQuery: (id: string) => request<SavedQueryExecuteResponse>(`/api/backend/api/v1/workspace/saved-queries/${encodeURIComponent(id)}/execute`, { method: 'POST' }, 30000),
  visualizations: (signal?: AbortSignal) => request<VisualizationRecord[]>('/api/backend/api/v1/workspace/visualizations', { signal }),
  createVisualization: (payload: { saved_query_id: string; title: string; chart_type: SavedChartType; config?: ChartConfig }) => request<VisualizationRecord>('/api/backend/api/v1/workspace/visualizations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  deleteVisualization: (id: string) => request<void>(`/api/backend/api/v1/workspace/visualizations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  dashboards: (signal?: AbortSignal) => request<DashboardRecord[]>('/api/backend/api/v1/workspace/dashboards', { signal }),
  dashboard: (id: string, signal?: AbortSignal) => request<DashboardDetail>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(id)}`, { signal }),
  createDashboard: (payload: { title: string; description?: string | null }) => request<DashboardRecord>('/api/backend/api/v1/workspace/dashboards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  updateDashboard: (id: string, payload: { title?: string; description?: string | null }) => request<DashboardRecord>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  deleteDashboard: (id: string) => request<void>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  addDashboardItem: (dashboardId: string, payload: { visualization_id: string; width?: 'half' | 'full' }) => request<DashboardDetail>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(dashboardId)}/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  reorderDashboardItems: (dashboardId: string, itemIds: string[]) => request<DashboardDetail>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(dashboardId)}/items/reorder`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item_ids: itemIds }) }),
  removeDashboardItem: (dashboardId: string, itemId: string) => request<void>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(dashboardId)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' }),
  refreshDashboard: (dashboardId: string) => request<DashboardRefreshResponse>(`/api/backend/api/v1/workspace/dashboards/${encodeURIComponent(dashboardId)}/refresh`, { method: 'POST' }, 60000),
  connections: (signal?: AbortSignal) => request<ConnectionSummary[]>('/api/backend/api/v1/connections', { signal }),
  createConnection: (payload: ConnectionCreateInput) => request<ConnectionSummary>('/api/backend/api/v1/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  updateConnection: (id: string, payload: ConnectionUpdateInput) => request<ConnectionSummary>(`/api/backend/api/v1/connections/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  deleteConnection: (id: string) => request<void>(`/api/backend/api/v1/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testConnection: (payload: ConnectionTestInput) => request<ConnectionTestResponse>('/api/backend/api/v1/connections/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, 20000),
  testSavedConnection: (id: string) => request<ConnectionTestResponse>(`/api/backend/api/v1/connections/${encodeURIComponent(id)}/test`, { method: 'POST' }, 20000),
  databaseHealth: (signal?: AbortSignal, connectionId?: string) => request<DatabaseHealth>(withConnection('/api/backend/api/v1/database/health', connectionId), { signal }, 8000),
  tables: (signal?: AbortSignal, connectionId?: string) => request<TablesResponse>(withConnection('/api/backend/api/v1/database/tables', connectionId), { signal }),
  schema: (signal?: AbortSignal, connectionId?: string) => request<SchemaResponse>(withConnection('/api/backend/api/v1/database/schema', connectionId), { signal }),
  ask: (question: string, signal?: AbortSignal, connectionId?: string, sessionId?: string) => {
    const body: { question: string; connection_id?: string; session_id?: string } = { question }
    if (connectionId && connectionId !== 'demo') body.connection_id = connectionId
    if (sessionId) body.session_id = sessionId
    return request<AgentResponse>('/api/backend/api/v1/agent/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }, 100000)
  },
  resetConversation: (sessionId: string, connectionId?: string) =>
    request<{ cleared: number }>('/api/backend/api/v1/agent/conversation/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(connectionId && connectionId !== 'demo' ? { session_id: sessionId, connection_id: connectionId } : { session_id: sessionId }),
    }),
  metrics: (signal?: AbortSignal) => request<MetricsSummary>('/api/dashboard/metrics', { signal }),
  evaluation: (signal?: AbortSignal) => request<EvaluationSummary>('/api/dashboard/evaluation', { signal }),
}
