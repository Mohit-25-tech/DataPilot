'use client'

import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts'
import { Check, Copy, Download, LockKeyhole, Table2 } from 'lucide-react'
import type { AgentResponse, QueryRows } from '@/lib/types'
import { compatibleCharts, toCsv, type ChartKind } from '@/lib/charts'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { formatNumber } from '@/lib/utils'

const SQL_TOKENS = /(\b(?:SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|ON|GROUP|BY|ORDER|LIMIT|WITH|AS|COUNT|SUM|AVG|MIN|MAX|DISTINCT|AND|OR|HAVING|DESC|ASC|IN|IS|NULL)\b|'[^']*'|\b\d+(?:\.\d+)?\b)/gi

export function SqlBlock({ sql }: { sql: string }) {
  const [copied, setCopied] = useState(false)
  const parts = sql.split(SQL_TOKENS)
  async function copy() { await navigator.clipboard.writeText(sql); setCopied(true); setTimeout(() => setCopied(false), 1800) }
  return <div className="overflow-hidden rounded-xl border border-border bg-background/60"><div className="flex items-center justify-between border-b border-border px-4 py-2 text-[11px] text-muted-foreground"><span className="flex items-center gap-2"><LockKeyhole size={12} /> Validated SQL</span><button onClick={copy} className="flex items-center gap-1.5 hover:text-foreground" aria-label="Copy SQL">{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy'}</button></div><pre className="overflow-x-auto px-4 py-4 text-xs leading-6 scrollbar-thin"><code>{parts.map((part, index) => <span key={index} className={/^'/.test(part) ? 'sql-string' : /^\d/.test(part) ? 'sql-number' : /^(SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|ON|GROUP|BY|ORDER|LIMIT|WITH|AS|COUNT|SUM|AVG|MIN|MAX|DISTINCT|AND|OR|HAVING|DESC|ASC|IN|IS|NULL)$/i.test(part) ? 'sql-keyword' : undefined}>{part}</span>)}</code></pre></div>
}

export function ResultsTable({ result }: { result: QueryRows }) {
  const [page, setPage] = useState(0)
  const pageSize = 25
  const start = page * pageSize
  return <><div className="max-h-[440px] overflow-auto scrollbar-thin"><table className="data-table"><thead><tr>{result.columns.map((column, index) => <th key={`${column}-${index}`} scope="col">{column}</th>)}</tr></thead><tbody>{result.rows.slice(start, start + pageSize).map((row, index) => <tr key={start + index}>{row.map((value, cell) => <td key={cell} title={value == null ? 'NULL' : String(value)}>{value == null ? <span className="italic text-muted-foreground">NULL</span> : String(value)}</td>)}</tr>)}</tbody></table></div>{result.rows.length > pageSize && <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground"><span>Rows {start + 1}–{Math.min(start + pageSize, result.rows.length)} of {result.rows.length}</span><div className="flex gap-2"><Button variant="outline" size="sm" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</Button><Button variant="outline" size="sm" disabled={start + pageSize >= result.rows.length} onClick={() => setPage(p => p + 1)}>Next</Button></div></div>}</>
}

export function ResultChart({ kind, result }: { kind: ChartKind; result: QueryRows }) {
  const data = result.rows.filter(row => row[0] != null && row[1] != null).map(row => ({ label: String(row[0]), x: Number(row[0]), value: Number(row[1]) })).filter(row => Number.isFinite(row.value))
  if (kind === 'kpi') return <div className="flex min-h-52 flex-col items-center justify-center"><div className="eyebrow">{result.columns[0]}</div><div className="mt-3 text-5xl font-semibold tracking-tighter text-primary">{result.rows[0]?.[0] == null ? 'NULL' : String(result.rows[0][0])}</div></div>
  if (!data.length) return <div className="p-10 text-center text-muted-foreground">No chartable values were returned.</div>
  return <div className="h-[300px] w-full p-4" role="img" aria-label={`${kind} chart of query results`}><ResponsiveContainer width="100%" height="100%">{kind === 'line' ? <LineChart data={data}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} /><Tooltip /><Line type="monotone" dataKey="value" stroke="var(--primary)" strokeWidth={2} dot={false} /></LineChart> : kind === 'pie' ? <PieChart><Tooltip /><Pie data={data} dataKey="value" nameKey="label" innerRadius={65} outerRadius={105} paddingAngle={2}>{data.map((_, index) => <Cell key={index} fill={['#8da6ff', '#7ce4d4', '#b49af4', '#f2bd7a', '#f08fa5', '#6fb7e8', '#b7d58c', '#d3a2c8'][index % 8]} />)}</Pie></PieChart> : kind === 'scatter' ? <ScatterChart><CartesianGrid stroke="var(--border)" /><XAxis dataKey="x" type="number" name={result.columns[0]} tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis dataKey="value" type="number" name={result.columns[1]} tick={{ fill: 'var(--muted)', fontSize: 11 }} /><Tooltip cursor={{ strokeDasharray: '3 3' }} /><Scatter data={data} fill="var(--primary)" /></ScatterChart> : <BarChart data={data}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 11 }} /><YAxis tick={{ fill: 'var(--muted)', fontSize: 11 }} /><Tooltip /><Bar dataKey="value" fill="var(--primary)" radius={[5, 5, 0, 0]} /></BarChart>}</ResponsiveContainer></div>
}

export function QueryResults({ response }: { response: AgentResponse }) {
  const result = response.result
  const choices = useMemo(() => result ? compatibleCharts(result, response.question) : ['table'] as ChartKind[], [result, response.question])
  const [choice, setChoice] = useState<ChartKind | null>(null)
  const selected = choice && choices.includes(choice) ? choice : choices[0]
  if (!result) return null
  function download() { if (!result) return; const blob = new Blob([toCsv(result)], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'datapilot-results.csv'; anchor.click(); URL.revokeObjectURL(url) }
  return <section className="panel overflow-hidden" aria-label="Query results"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4"><div className="flex items-center gap-3"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><Table2 size={16} /></div><div><h3 className="text-sm font-semibold">Results</h3><p className="text-[11px] text-muted-foreground">{formatNumber(result.returned_row_count)} rows · {result.columns.length} columns</p></div>{result.truncated && <Badge className="text-amber-300">Truncated</Badge>}</div><div className="flex items-center gap-2"><div className="flex rounded-lg border border-border p-1" aria-label="Visualization type">{choices.map(kind => <button key={kind} onClick={() => setChoice(kind)} aria-pressed={selected === kind} className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize ${selected === kind ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{kind}</button>)}</div><Button size="sm" variant="outline" onClick={download} aria-label="Export results as CSV"><Download size={13} /><span className="hidden sm:inline">CSV</span></Button></div></div>{!result.rows.length ? <div className="py-16 text-center text-muted-foreground">No rows matched this query.</div> : selected === 'table' ? <ResultsTable result={result} /> : <ResultChart kind={selected} result={result} />}{result.truncated && <p className="border-t border-border px-5 py-3 text-xs text-amber-300">The backend capped this result. Charts and exports include only the returned rows.</p>}</section>
}
