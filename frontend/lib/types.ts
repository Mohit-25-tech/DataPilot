export type AgentStatus = 'completed' | 'clarification_required' | 'unsupported' | 'cannot_answer' | 'rejected' | 'failed' | 'timeout' | 'budget_exceeded'

export interface PolicyViolation { code: string; message: string }
export interface ValidationResult { allowed: boolean; policy_version: string; violations: PolicyViolation[]; validation_latency_ms: number }
export interface QueryRows { columns: string[]; rows: (string | number | boolean | null)[][]; returned_row_count: number; truncated: boolean }
export interface AgentTrace { node: string; tool: string | null; status: string; duration_ms: number; retry_attempt: number; code: string | null; route: string | null }
export interface ProviderAttempt { task: string; provider: string; model: string; status: 'completed' | 'failed'; latency_ms: number; input_tokens: number | null; output_tokens: number | null; estimated_cost_usd: string | null; reason: string | null }
export type InsightType =
  | 'scalar'
  | 'ranking'
  | 'distribution'
  | 'trend'
  | 'comparison'
  | 'summary'
  | 'tie'
  | 'completeness'
export type RecommendedChartType = 'kpi' | 'bar' | 'horizontal_bar' | 'line' | 'pie' | 'scatter' | 'table'
export type ResultPattern = 'empty' | 'scalar' | 'ranked' | 'grouped' | 'time_series' | 'detail_table' | 'ambiguous'
export interface AnalyticalInsight { type: InsightType; label: string; description: string }
export interface AnalyticalKpi { label: string; value: number | string; unit?: string | null; detail?: string | null }
export interface ChartRecommendation {
  type: RecommendedChartType
  x_key?: string | null
  y_key?: string | null
  reason?: string | null
  compatible_types?: RecommendedChartType[]
}
export interface AnalyticalSummary {
  pattern: ResultPattern
  answer: string
  insights: AnalyticalInsight[]
  kpis: AnalyticalKpi[]
  recommended_chart: ChartRecommendation
  warnings: string[]
  synthesis_latency_ms: number
}
export interface ConversationMetadata {
  session_id?: string | null
  turn_type: 'independent' | 'followup' | 'clarification_response' | 'presentation_only' | 'reset'
  context_used: boolean
  resolved_question?: string | null
  pending_clarification: boolean
  context_turn_count: number
  requested_chart_type?: RecommendedChartType | null
}
export interface AgentResponse {
  request_id: string
  status: AgentStatus
  question: string
  intent: string | null
  answer: string
  sql: string | null
  validation: ValidationResult | null
  result: QueryRows | null
  analysis?: AnalyticalSummary | null
  context?: ConversationMetadata | null
  agent: { retry_count: number; tool_call_count: number; trace: AgentTrace[] }
  metrics: {
    total_latency_ms: number
    input_tokens: number | null
    output_tokens: number | null
    model_identifier: string | null
    provider_attempts: ProviderAttempt[]
    fallback_count: number
    estimated_cost_usd: string | null
    cache_status?: 'miss' | 'plan_hit' | 'coalesced' | 'not_applicable'
    cache_type?: 'query_plan' | null
    skipped_llm_calls?: number
    db_acquire_ms?: number | null
    schema_cache_hit?: boolean | null
  }
}
export interface DatabaseHealth { status: string; database_type: string | null; available: boolean }
export interface AccountProfile {
  id: string
  email: string
  display_name: string | null
  theme: 'dark' | 'light'
  preferred_connection_id?: string
  default_chart_type?: 'auto' | 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'
}
export interface PreferencesUpdateInput {
  theme?: 'dark' | 'light'
  preferred_connection_id?: string
  default_chart_type?: 'auto' | 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'
}
export interface QueryHistoryItem {
  id: string
  question: string
  sql_text: string | null
  connection_id: string
  connection_name: string | null
  status: string
  duration_ms: number
  row_count: number | null
  error_category: string | null
  created_at: string
}
export interface QueryHistoryPage {
  items: QueryHistoryItem[]
  total: number
  limit: number
  offset: number
}
export interface SavedQueryRecord {
  id: string
  title: string
  description: string | null
  question: string
  sql_text: string | null
  connection_id: string
  created_at: string
  updated_at: string
}
export interface SavedQueryExecuteResponse {
  saved_query_id: string
  connection_id: string
  status: string
  sql: string
  validation: ValidationResult | null
  result: QueryRows | null
  execution_latency_ms: number | null
  error_code: string | null
  error_message: string | null
}
export interface ChartConfig {
  x_key?: string | null
  y_key?: string | null
  x_label?: string | null
  y_label?: string | null
  show_legend?: boolean
  show_grid?: boolean
}
export type SavedChartType = 'kpi' | 'bar' | 'line' | 'pie' | 'scatter' | 'table'
export interface VisualizationRecord {
  id: string
  saved_query_id: string
  title: string
  chart_type: SavedChartType
  config: ChartConfig
  question?: string | null
  connection_id?: string | null
  created_at: string
  updated_at: string
}
export interface DashboardItemRecord {
  id: string
  dashboard_id: string
  visualization_id: string
  position: number
  width: 'half' | 'full'
  visualization_title: string
  chart_type: SavedChartType
  config: ChartConfig
  saved_query_id: string
  question: string
  sql_text: string | null
  connection_id: string
}
export interface DashboardRecord {
  id: string
  title: string
  description: string | null
  item_count: number
  created_at: string
  updated_at: string
}
export interface DashboardDetail extends DashboardRecord {
  items: DashboardItemRecord[]
}
export interface DashboardItemRefreshResult {
  item_id: string
  visualization_id: string
  status: string
  result: QueryRows | null
  execution_latency_ms: number | null
  error_code: string | null
  error_message: string | null
}
export interface DashboardRefreshResponse {
  dashboard_id: string
  items: DashboardItemRefreshResult[]
}
export type TlsMode = 'require' | 'verify-ca' | 'verify-full'
export interface ConnectionSummary {
  id: string
  name: string
  db_type: 'sqlite' | 'postgresql'
  host: string | null
  port: number | null
  database_name: string
  username: string | null
  tls_mode: TlsMode | null
  allowed_schemas: string[]
  allowed_tables: string[]
  credential_version: number
  last_status: 'untested' | 'connected' | 'failed'
  last_tested_at: string | null
  is_demo: boolean
  created_at?: string | null
  updated_at?: string | null
}
export interface ConnectionCreateInput {
  name: string
  db_type: 'postgresql'
  host: string
  port: number
  database_name: string
  username: string
  password: string
  tls_mode: TlsMode
  allowed_schemas: string[]
  allowed_tables: string[]
}
export interface ConnectionUpdateInput {
  name?: string
  host?: string
  port?: number
  database_name?: string
  username?: string
  password?: string
  tls_mode?: TlsMode
  allowed_schemas?: string[]
  allowed_tables?: string[]
}
export interface ConnectionTestInput {
  db_type: 'postgresql'
  host: string
  port: number
  database_name: string
  username: string
  password: string
  tls_mode: TlsMode
}
export interface ConnectionTestResponse {
  ok: boolean
  status: 'connected' | 'failed'
  latency_ms: number | null
  message: string
}
export interface DatabaseInfo { database_type: string; database_name: string; connection_status: string; table_count: number }
export interface ColumnInfo { name: string; data_type: string; nullable: boolean; is_primary_key: boolean; default: string | null; foreign_key: string | null }
export interface ForeignKeyInfo { source_table: string; source_column: string; referenced_table: string; referenced_column: string }
export interface TableInfo { name: string; columns: ColumnInfo[]; primary_key: string[]; foreign_keys: ForeignKeyInfo[]; column_count: number; row_count: number | null }
export interface SchemaResponse { database: DatabaseInfo; tables: TableInfo[]; relationships: ForeignKeyInfo[] }
export interface TablesResponse { database: DatabaseInfo; tables: { name: string; column_count: number; row_count: number | null }[] }

export interface MetricsSummary {
  apiRequests: number
  apiSuccessRate: number | null
  averageLatencyMs: number | null
  p95LatencyMs?: number | null
  providerRequests: { provider: string; count: number }[]
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
  fallbacks: number
  llmFailures?: number
  guardrailRejections: number
  sqlGuardrailRejections?: number
  intentPolicyRejections?: number
  mcpCalls: number
  mcpAverageLatencyMs: number | null
  sqlTimeouts: number
  agentOutcomes?: Record<string, number>
  cacheStats?: {
    planHits: number
    planMisses: number
    planCoalesced: number
    planStaleRejected: number
    schemaHits: number
    schemaMisses: number
    llmCallsSkipped: number
  }
  uptimeScope: string
}
export interface EvaluationSummary {
  measurement: 'mocked' | 'live'
  mode: string
  dataset_version: number
  overall: Record<string, number | string | null>
  categories: Record<string, Record<string, number | string | null>>
  providers: Record<string, Record<string, number | string | null>>
}
