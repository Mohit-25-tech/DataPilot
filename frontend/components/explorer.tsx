'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Columns3, Database, KeyRound, Search, Workflow } from 'lucide-react'
import { api } from '@/lib/api'
import { useActiveConnection } from '@/components/providers'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { PageHeader } from '@/components/shared/page-header'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { SchemaResponse } from '@/lib/types'
import { cn, formatNumber } from '@/lib/utils'

function RelationshipMap({
  schema,
  selected,
  onSelect,
}: {
  schema: SchemaResponse
  selected: string
  onSelect: (name: string) => void
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const focusTable = hovered || selected
  const tables = schema.tables.slice(0, 12)
  const center = { x: 380, y: 205 }
  const radiusX = tables.length > 6 ? 275 : 230
  const radiusY = tables.length > 6 ? 142 : 120
  const points = Object.fromEntries(
    tables.map((table, index) => [
      table.name,
      {
        x: center.x + Math.cos((index * Math.PI * 2) / Math.max(tables.length, 1) - Math.PI / 2) * radiusX,
        y: center.y + Math.sin((index * Math.PI * 2) / Math.max(tables.length, 1) - Math.PI / 2) * radiusY,
      },
    ]),
  )

  const links = schema.relationships.filter(link => points[link.source_table] && points[link.referenced_table])
  const connected = new Set<string>([focusTable])
  for (const link of links) {
    if (link.source_table === focusTable) connected.add(link.referenced_table)
    if (link.referenced_table === focusTable) connected.add(link.source_table)
  }

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-border bg-background/60 p-3 scrollbar-thin">
        <svg viewBox="0 0 760 410" className="w-full min-w-[620px]" role="img" aria-label="Authorized database relationship map">
          <defs>
            <marker id="dp-rel-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
            </marker>
            <marker id="dp-rel-arrow-active" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--primary)" />
            </marker>
          </defs>

          {links.map((link, index) => {
            const activeEdge = link.source_table === focusTable || link.referenced_table === focusTable
            const p1 = points[link.source_table]
            const p2 = points[link.referenced_table]
            return (
              <line
                key={`${link.source_table}-${link.referenced_table}-${index}`}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={activeEdge ? 'var(--primary)' : 'var(--border-strong)'}
                strokeWidth={activeEdge ? 2 : 1.25}
                strokeOpacity={activeEdge ? 0.95 : 0.3}
                markerEnd={activeEdge ? 'url(#dp-rel-arrow-active)' : 'url(#dp-rel-arrow)'}
              />
            )
          })}

          {tables.map(table => {
            const point = points[table.name]
            const isSelected = selected === table.name
            const isRelated = connected.has(table.name)
            return (
              <g
                key={table.name}
                role="button"
                tabIndex={0}
                aria-label={`Select ${table.name} table`}
                onClick={() => onSelect(table.name)}
                onMouseEnter={() => setHovered(table.name)}
                onMouseLeave={() => setHovered(null)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect(table.name)
                  }
                }}
                className="cursor-pointer outline-none"
                opacity={isRelated ? 1 : 0.45}
              >
                <rect
                  x={point.x - 66}
                  y={point.y - 22}
                  width="132"
                  height="44"
                  rx="7"
                  fill={isSelected ? 'var(--primary)' : 'var(--card)'}
                  stroke={isSelected ? 'var(--primary)' : isRelated ? 'var(--border-strong)' : 'var(--border)'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
                <text
                  x={point.x}
                  y={point.y - 2}
                  textAnchor="middle"
                  fill={isSelected ? 'var(--primary-foreground)' : 'var(--foreground)'}
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {table.name.length > 14 ? `${table.name.slice(0, 13)}…` : table.name}
                </text>
                <text
                  x={point.x}
                  y={point.y + 13}
                  textAnchor="middle"
                  fill={isSelected ? 'var(--primary-foreground)' : 'var(--muted)'}
                  fontSize="10"
                  opacity={isSelected ? 0.85 : 1}
                >
                  {table.column_count} cols
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Select or hover a table node to highlight its foreign-key connections. Showing policy-visible tables only
        {schema.tables.length > 12 ? ` (first 12 of ${schema.tables.length}).` : '.'}
      </p>
    </div>
  )
}

export function Explorer() {
  const { activeConnectionId } = useActiveConnection()
  const schema = useQuery({
    queryKey: ['schema', activeConnectionId],
    queryFn: ({ signal }) => api.schema(signal, activeConnectionId),
  })
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')

  useEffect(() => {
    const target = new URLSearchParams(window.location.search).get('table')
    if (!target) return
    const id = window.setTimeout(() => setSelected(target), 0)
    return () => window.clearTimeout(id)
  }, [])

  const tables = useMemo(
    () =>
      schema.data?.tables.filter(
        table =>
          table.name.toLowerCase().includes(search.toLowerCase()) ||
          table.columns.some(column => column.name.toLowerCase().includes(search.toLowerCase())),
      ) || [],
    [schema.data, search],
  )
  const active = schema.data?.tables.find(table => table.name === selected) || tables[0]
  const activeLinks =
    schema.data?.relationships.filter(
      link => active && (link.source_table === active.name || link.referenced_table === active.name),
    ) || []

  return (
    <div className="space-y-5">
      <PageHeader
        title="Database Explorer"
        description={
          schema.data
            ? `Inspecting approved schema for ${schema.data.database.database_name} (${schema.data.database.database_type}).`
            : 'Inspect policy-approved tables, column types, keys, and foreign-key relationships.'
        }
        badge={
          schema.data ? <Badge>{formatNumber(schema.data.tables.length)} approved tables</Badge> : undefined
        }
      />

      {schema.isError ? (
        <ErrorBanner
          title="Schema unavailable"
          message="Confirm the backend and selected analytics database are reachable."
          onRetry={() => void schema.refetch()}
        />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
          {/* Schema Navigation Panel */}
          <aside className="overflow-hidden rounded-lg border border-border bg-card lg:sticky lg:top-[calc(var(--topbar-height)+20px)]">
            <div className="border-b border-border p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <label htmlFor="explorer-search" className="sr-only">Search tables and columns</label>
                <Input
                  id="explorer-search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder="Filter tables or columns…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
            </div>

            <div className="max-h-[480px] overflow-y-auto p-1.5 scrollbar-thin">
              <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Tables · {tables.length}
              </div>
              {schema.isPending ? (
                <div className="space-y-1.5 p-2">
                  {[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-8 w-full" />)}
                </div>
              ) : tables.length ? (
                tables.map(table => {
                  const isActive = active?.name === table.name
                  return (
                    <button
                      key={table.name}
                      type="button"
                      onClick={() => setSelected(table.name)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                        isActive
                          ? 'bg-surface-2 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-surface-2/60 hover:text-foreground',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-mono">
                        <Database className={cn('h-3.5 w-3.5 shrink-0', isActive && 'text-primary')} aria-hidden="true" />
                        <span className="truncate">{table.name}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {table.column_count}
                      </span>
                    </button>
                  )
                })
              ) : (
                <p className="px-3 py-4 text-xs text-muted-foreground">No matching approved tables.</p>
              )}
            </div>
          </aside>

          {/* Table Metadata Workspace */}
          <div className="min-w-0">
            {schema.isPending ? (
              <Skeleton className="h-96 w-full" />
            ) : !active ? (
              <EmptyState
                icon={Database}
                title="No table selected"
                description="Choose an approved table from the schema list to inspect its columns and relationships."
              />
            ) : (
              <section className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Columns3 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <div className="min-w-0">
                      <h2 className="truncate font-mono text-sm font-semibold text-foreground">{active.name}</h2>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {active.column_count} column{active.column_count === 1 ? '' : 's'} · {active.foreign_keys.length} foreign key{active.foreign_keys.length === 1 ? '' : 's'}
                        {active.row_count != null ? ` · ${formatNumber(active.row_count)} rows` : ''}
                      </p>
                    </div>
                  </div>
                  <Badge>Read-only metadata</Badge>
                </div>

                <Tabs defaultValue="columns" className="p-4">
                  <TabsList>
                    <TabsTrigger value="columns">Columns ({active.column_count})</TabsTrigger>
                    <TabsTrigger value="map">
                      <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
                      Relationship map
                    </TabsTrigger>
                    <TabsTrigger value="relations">Relationships ({activeLinks.length})</TabsTrigger>
                  </TabsList>

                  <TabsContent value="columns">
                    <div className="overflow-hidden rounded-md border border-border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Column</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Nullable</TableHead>
                            <TableHead>Key</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {active.columns.map(column => (
                            <TableRow key={column.name}>
                              <TableCell className="font-mono text-xs font-medium text-foreground">{column.name}</TableCell>
                              <TableCell className="font-mono text-xs text-primary">{column.data_type}</TableCell>
                              <TableCell className="text-xs text-muted-foreground">{column.nullable ? 'Yes' : 'No'}</TableCell>
                              <TableCell className="text-xs">
                                {column.is_primary_key ? (
                                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-warning">
                                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                                    PK
                                  </span>
                                ) : column.foreign_key ? (
                                  <span className="font-mono text-[11px] font-medium text-info">
                                    FK → {column.foreign_key}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </TabsContent>

                  <TabsContent value="map">
                    {schema.data && (
                      <RelationshipMap schema={schema.data} selected={active.name} onSelect={setSelected} />
                    )}
                  </TabsContent>

                  <TabsContent value="relations">
                    {activeLinks.length ? (
                      <div className="divide-y divide-border overflow-hidden rounded-md border border-border">
                        {activeLinks.map((link, index) => {
                          const target = link.source_table === active.name ? link.referenced_table : link.source_table
                          return (
                            <button
                              key={`${link.source_table}-${link.source_column}-${index}`}
                              type="button"
                              onClick={() => setSelected(target)}
                              className="flex w-full flex-wrap items-center gap-2 bg-card px-4 py-2.5 text-left font-mono text-xs transition-colors hover:bg-surface-2/60"
                            >
                              <span className="text-foreground">
                                {link.source_table}.{link.source_column}
                              </span>
                              <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                              <span className="text-primary">
                                {link.referenced_table}.{link.referenced_column}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                        No visible foreign-key relationships for {active.name}.
                      </p>
                    )}
                  </TabsContent>
                </Tabs>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
