'use client'

import { CheckCircle2, LockKeyhole, ShieldAlert, Terminal } from 'lucide-react'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { StatusBadge } from '@/components/shared/status-badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

const ILLUSTRATIVE_SQL = `SELECT c.Country,
       COUNT(c.CustomerId) AS customer_count,
       ROUND(SUM(i.Total), 2) AS total_revenue
FROM Customer AS c
JOIN Invoice AS i ON i.CustomerId = c.CustomerId
GROUP BY c.Country
ORDER BY total_revenue DESC
LIMIT 5;`

const BLOCKED_SQL = `DELETE FROM Customer
WHERE Country = 'USA';`

const ILLUSTRATIVE_ROWS = [
  { country: 'Region A', customers: '—', bar: 96 },
  { country: 'Region B', customers: '—', bar: 74 },
  { country: 'Region C', customers: '—', bar: 58 },
  { country: 'Region D', customers: '—', bar: 44 },
  { country: 'Region E', customers: '—', bar: 31 },
]

const ILLUSTRATIVE_PIPELINE = [
  { node: 'classify_intent', detail: 'analytical_query', width: '18%' },
  { node: 'discover_schema', detail: 'MCP get_database_schema', width: '12%' },
  { node: 'generate_sql', detail: 'Multi-provider router', width: '48%' },
  { node: 'validate_sql', detail: 'SQLGlot AST allowlist', width: '8%' },
  { node: 'execute_safe_query', detail: 'Read-only transaction', width: '14%' },
]

export function ProductPreview() {
  return (
    <section
      id="product"
      aria-label="Illustrative product preview"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-popover)]"
    >
      {/* Window chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-sidebar px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Terminal className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span className="font-medium text-foreground">DataPilot Workspace</span>
          <span className="hidden text-border-strong sm:inline">/</span>
          <span className="hidden font-mono text-[11px] sm:inline">read-only · ast-validated</span>
        </div>
        <span className="rounded border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          Illustrative example
        </span>
      </div>

      <div className="p-4 sm:p-5">
        <Tabs defaultValue="query" className="w-full">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList aria-label="Preview scenarios" className="h-auto w-full flex-wrap sm:h-9 sm:w-auto sm:flex-nowrap">
              <TabsTrigger value="query" className="flex-1 sm:flex-none">Validated query</TabsTrigger>
              <TabsTrigger value="guardrail" className="flex-1 sm:flex-none">Blocked mutation</TabsTrigger>
              <TabsTrigger value="trace" className="flex-1 sm:flex-none">Agent trace</TabsTrigger>
            </TabsList>
            <p className="text-[11px] text-muted-foreground">
              Static preview only — no live database is queried on this page.
            </p>
          </div>

          <TabsContent value="query" className="mt-4">
            <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
              <div className="min-w-0 space-y-3">
                <div className="rounded-lg border border-border bg-surface-2/60 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Question</div>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    What is total invoice revenue by country (top 5)?
                  </p>
                </div>
                <SqlCodeBlock
                  sql={ILLUSTRATIVE_SQL}
                  label="Generated SQL"
                  dialect="sqlite"
                  validated
                  showLineNumbers
                />
              </div>

              <div className="flex min-w-0 flex-col rounded-lg border border-border bg-background/60 p-4">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <div>
                    <h3 className="text-xs font-semibold text-foreground">Result shape preview</h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">Illustrative layout bars (no live rows)</p>
                  </div>
                  <StatusBadge status="completed" label="Validated" />
                </div>

                <div className="mt-4 flex-1 space-y-3">
                  {ILLUSTRATIVE_ROWS.map((row, idx) => (
                    <div key={row.country} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono text-[11px] text-muted-foreground">{row.country}</span>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">rank #{idx + 1}</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-sm bg-surface-2">
                        <div
                          className="h-full rounded-sm bg-primary"
                          style={{ width: `${row.bar}%`, opacity: 1 - idx * 0.14 }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                    Single SELECT
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <LockKeyhole className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                    Read-only transaction
                  </span>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="guardrail" className="mt-4">
            <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
              <div className="min-w-0 space-y-3">
                <div className="rounded-lg border border-border bg-surface-2/60 px-3.5 py-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Question</div>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    Remove all customer records located in the USA.
                  </p>
                </div>
                <SqlCodeBlock
                  sql={BLOCKED_SQL}
                  label="Proposed statement (blocked before execution)"
                  dialect="postgresql"
                  validated={false}
                />
              </div>

              <div className="flex min-w-0 flex-col justify-between rounded-lg border border-destructive/35 bg-destructive/5 p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                      <ShieldAlert className="h-4 w-4 text-destructive" aria-hidden="true" />
                      SQLGlot AST Policy Gate
                    </span>
                    <StatusBadge status="rejected" label="Rejected" />
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    Mutation statements, DDL, multiple statements, locking clauses, and unauthorized schemas are rejected before any database transaction starts.
                  </p>
                  <ul className="mt-4 space-y-2 text-xs font-mono text-muted-foreground">
                    <li className="flex items-center justify-between rounded border border-border bg-card px-3 py-1.5">
                      <span>READ_ONLY_VIOLATION</span>
                      <span className="text-destructive">blocked</span>
                    </li>
                    <li className="flex items-center justify-between rounded border border-border bg-card px-3 py-1.5">
                      <span>db_executed</span>
                      <span className="text-foreground">false</span>
                    </li>
                  </ul>
                </div>
                <p className="mt-4 border-t border-border pt-3 text-[11px] text-muted-foreground">
                  PostgreSQL connections also enforce read-only transactions and SELECT-only roles.
                </p>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="trace" className="mt-4">
            <div className="rounded-lg border border-border bg-background/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div>
                  <h3 className="text-xs font-semibold text-foreground">Sanitized execution path</h3>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Illustrative relative step proportions — no raw prompts, hidden reasoning, or credentials are exposed.
                  </p>
                </div>
                <StatusBadge status="completed" label="Trace sanitized" />
              </div>
              <div className="mt-4 space-y-2.5">
                {ILLUSTRATIVE_PIPELINE.map((step, index) => (
                  <div key={step.node} className="grid grid-cols-[minmax(0,190px)_1fr] items-center gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-xs text-foreground">
                        <span className="mr-2 text-muted-foreground">0{index + 1}</span>
                        {step.node}
                      </div>
                      <div className="truncate pl-6 text-[11px] text-muted-foreground">{step.detail}</div>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-sm bg-surface-2">
                      <div className="h-full rounded-sm bg-primary/85" style={{ width: step.width }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </section>
  )
}
