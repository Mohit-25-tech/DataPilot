export type AgentStatus = 'completed' | 'clarification_required' | 'unsupported' | 'cannot_answer' | 'rejected' | 'failed' | 'timeout' | 'budget_exceeded'

export interface PolicyViolation { code: string; message: string }
export interface ValidationResult { allowed: boolean; policy_version: string; violations: PolicyViolation[]; validation_latency_ms: number }
export interface QueryRows { columns: string[]; rows: (string | number | boolean | null)[][]; returned_row_count: number; truncated: boolean }
export interface AgentTrace { node: string; tool: string | null; status: string; duration_ms: number; retry_attempt: number; code: string | null; route: string | null }
export interface ProviderAttempt { task: string; provider: string; model: string; status: 'completed' | 'failed'; latency_ms: number; input_tokens: number | null; output_tokens: number | null; estimated_cost_usd: string | null; reason: string | null }
export interface AgentResponse {
  request_id: string
  status: AgentStatus
  question: string
  intent: string | null
  answer: string
  sql: string | null
  validation: ValidationResult | null
  result: QueryRows | null
  agent: { retry_count: number; tool_call_count: number; trace: AgentTrace[] }
  metrics: { total_latency_ms: number; input_tokens: number | null; output_tokens: number | null; model_identifier: string | null; provider_attempts: ProviderAttempt[]; fallback_count: number; estimated_cost_usd: string | null }
}
export interface DatabaseHealth { status: string; database_type: string | null; available: boolean }
export interface AccountProfile { id: string; email: string; display_name: string | null; theme: 'dark' | 'light' }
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
  providerRequests: { provider: string; count: number }[]
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
  fallbacks: number
  guardrailRejections: number
  mcpCalls: number
  mcpAverageLatencyMs: number | null
  sqlTimeouts: number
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
