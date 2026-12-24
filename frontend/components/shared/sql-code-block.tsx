'use client'

import { useMemo, useState } from 'react'
import { Check, Copy, LockKeyhole, Maximize2, WrapText } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { toast } from '@/components/ui/sonner'
import { cn } from '@/lib/utils'

type TokenKind = 'plain' | 'comment' | 'string' | 'keyword' | 'function' | 'number'

interface SqlToken {
  kind: TokenKind
  text: string
}

const KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS',
  'ON', 'GROUP', 'BY', 'ORDER', 'LIMIT', 'OFFSET', 'WITH', 'RECURSIVE', 'AS', 'DISTINCT',
  'AND', 'OR', 'NOT', 'HAVING', 'DESC', 'ASC', 'IN', 'IS', 'NULL', 'CASE', 'WHEN', 'THEN',
  'ELSE', 'END', 'UNION', 'ALL', 'EXISTS', 'BETWEEN', 'LIKE', 'ILIKE', 'CAST', 'NULLS',
  'FIRST', 'LAST', 'FILTER', 'OVER', 'PARTITION', 'TRUE', 'FALSE', 'INTERVAL',
])

const FUNCTIONS = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'NULLIF', 'ROUND', 'LOWER', 'UPPER',
  'LENGTH', 'SUBSTR', 'SUBSTRING', 'TRIM', 'STRFTIME', 'DATE_TRUNC', 'EXTRACT', 'TO_CHAR',
  'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LAG', 'LEAD', 'CONCAT',
])

const TOKEN_RE =
  /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g

function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  let lastIndex = 0
  for (const match of sql.matchAll(TOKEN_RE)) {
    const start = match.index ?? 0
    if (start > lastIndex) tokens.push({ kind: 'plain', text: sql.slice(lastIndex, start) })
    const value = match[0]
    let kind: TokenKind = 'plain'
    if (value.startsWith('--') || value.startsWith('/*')) {
      kind = 'comment'
    } else if (value.startsWith("'")) {
      kind = 'string'
    } else if (/^\d/.test(value)) {
      kind = 'number'
    } else {
      const upper = value.toUpperCase()
      const nextChar = sql[start + value.length]
      if (FUNCTIONS.has(upper) && nextChar === '(') {
        kind = 'function'
      } else if (KEYWORDS.has(upper)) {
        kind = 'keyword'
      }
    }
    tokens.push({ kind, text: value })
    lastIndex = start + value.length
  }
  if (lastIndex < sql.length) tokens.push({ kind: 'plain', text: sql.slice(lastIndex) })
  return tokens
}

function classForToken(kind: TokenKind): string | undefined {
  switch (kind) {
    case 'comment':
      return 'sql-comment'
    case 'string':
      return 'sql-string'
    case 'keyword':
      return 'sql-keyword'
    case 'function':
      return 'sql-function'
    case 'number':
      return 'sql-number'
    default:
      return undefined
  }
}

/** Presentation-only formatter; never alters the original SQL string used for copy or execution. */
function formatSqlForDisplay(sql: string): string {
  const normalized = sql.replace(/\r\n/g, '\n').trim()
  if (normalized.includes('\n')) return normalized
  return normalized
    .replace(/\b(FROM|WHERE|LEFT JOIN|RIGHT JOIN|INNER JOIN|FULL JOIN|CROSS JOIN|JOIN|GROUP BY|HAVING|ORDER BY|LIMIT|OFFSET|UNION ALL|UNION)\b/gi, '\n$1')
    .replace(/^\n+/, '')
}

function SqlLines({
  lines,
  showLineNumbers,
  wrapLines,
}: {
  lines: string[]
  showLineNumbers: boolean
  wrapLines: boolean
}) {
  return (
    <pre
      className={cn(
        'bg-background/70 px-0 py-3 font-mono text-[12.5px] leading-6 scrollbar-thin',
        wrapLines ? 'overflow-x-hidden' : 'overflow-x-auto',
      )}
    >
      <code className={cn('block', wrapLines ? 'w-full' : 'min-w-max')}>
        {lines.map((line, lineIdx) => {
          const tokens = tokenizeSql(line)
          return (
            <span key={lineIdx} className="flex px-3.5 hover:bg-surface-2/40">
              {showLineNumbers && (
                <span
                  aria-hidden="true"
                  className="mr-4 inline-block w-6 shrink-0 select-none text-right text-muted-foreground/60 tabular-nums"
                >
                  {lineIdx + 1}
                </span>
              )}
              <span className={wrapLines ? 'min-w-0 flex-1 whitespace-pre-wrap break-words' : 'whitespace-pre'}>
                {tokens.length ? (
                  tokens.map((tok, tokIdx) => (
                    <span key={tokIdx} className={classForToken(tok.kind)}>
                      {tok.text}
                    </span>
                  ))
                ) : (
                  ' '
                )}
              </span>
            </span>
          )
        })}
      </code>
    </pre>
  )
}

interface SqlCodeBlockProps {
  sql: string
  label?: string
  dialect?: 'sqlite' | 'postgresql' | string
  showLineNumbers?: boolean
  validated?: boolean
  allowExpand?: boolean
  defaultWrap?: boolean
  className?: string
}

export function SqlCodeBlock({
  sql,
  label = 'SQL query',
  dialect,
  showLineNumbers = true,
  validated = false,
  allowExpand = true,
  defaultWrap = false,
  className,
}: SqlCodeBlockProps) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const [wrapLines, setWrapLines] = useState(defaultWrap)
  const [expanded, setExpanded] = useState(false)

  const displayLines = useMemo(() => formatSqlForDisplay(sql).split('\n'), [sql])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      setCopyError(false)
      toast.success('SQL copied to clipboard')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopyError(true)
      toast.error('Could not copy SQL to clipboard')
      window.setTimeout(() => setCopyError(false), 2200)
    }
  }

  return (
    <>
      <div
        data-slot="sql-code-block"
        className={cn('overflow-hidden rounded-lg border border-border bg-card', className)}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2 text-[11px] text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            {validated && <LockKeyhole className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />}
            <span className="truncate font-medium text-foreground">{label}</span>
            {dialect && (
              <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                {dialect}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setWrapLines(value => !value)}
              aria-pressed={wrapLines}
              aria-label={wrapLines ? 'Disable SQL line wrapping' : 'Enable SQL line wrapping'}
              className={cn(
                'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                wrapLines ? 'bg-surface-3 text-foreground' : 'text-muted-foreground',
              )}
            >
              <WrapText className="h-3 w-3" aria-hidden="true" />
              <span className="hidden sm:inline">Wrap</span>
            </button>
            {allowExpand && (
              <button
                type="button"
                onClick={() => setExpanded(true)}
                aria-label="Expand SQL viewer"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline">Expand</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy SQL"
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-surface-3 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {copied ? <Check className="h-3 w-3 text-success" aria-hidden="true" /> : <Copy className="h-3 w-3" aria-hidden="true" />}
              <span>{copied ? 'Copied' : copyError ? 'Copy failed' : 'Copy'}</span>
            </button>
          </div>
        </div>
        <span className="sr-only" aria-live="polite">
          {copied ? 'SQL copied to clipboard.' : copyError ? 'Copy failed.' : ''}
        </span>
        <SqlLines lines={displayLines} showLineNumbers={showLineNumbers} wrapLines={wrapLines} />
      </div>

      {allowExpand && (
        <Dialog open={expanded} onOpenChange={setExpanded}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-sm">
                {validated && <LockKeyhole className="h-4 w-4 text-success" aria-hidden="true" />}
                <span>{label}</span>
                {dialect && (
                  <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {dialect}
                  </span>
                )}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Formatted for readability only. Copying preserves the exact original SQL statement.
              </DialogDescription>
            </DialogHeader>
            <div className="max-h-[65vh] overflow-auto rounded-lg border border-border">
              <SqlLines lines={displayLines} showLineNumbers={showLineNumbers} wrapLines />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-3"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? 'Copied original SQL' : 'Copy original SQL'}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
