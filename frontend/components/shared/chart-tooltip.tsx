'use client'

import { cn, formatNumber } from '@/lib/utils'

interface TooltipEntry {
  name?: string | number
  value?: string | number | ReadonlyArray<string | number> | null
  color?: string
  dataKey?: string | number | ((obj: unknown) => unknown)
}

interface ChartTooltipProps {
  active?: boolean
  label?: string | number
  payload?: ReadonlyArray<TooltipEntry>
  valueFormatter?: (value: number | string) => string
  className?: string
}

export function ChartTooltip({
  active,
  label,
  payload,
  valueFormatter,
  className,
}: ChartTooltipProps) {
  if (!active || !payload?.length) return null

  return (
    <div
      data-slot="chart-tooltip"
      className={cn(
        'min-w-[140px] rounded-md border border-border-strong bg-popover px-3 py-2 text-xs text-popover-foreground shadow-[var(--shadow-popover)]',
        className,
      )}
    >
      {label !== undefined && label !== null && String(label) !== '' && (
        <div className="mb-1.5 border-b border-border pb-1 font-medium text-foreground">{String(label)}</div>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const raw = entry.value
          const normalized = Array.isArray(raw) ? raw.join(', ') : raw
          const formatted =
            normalized == null
              ? 'Unavailable'
              : valueFormatter && (typeof normalized === 'string' || typeof normalized === 'number')
                ? valueFormatter(normalized)
                : typeof normalized === 'number'
                  ? formatNumber(normalized, Number.isInteger(normalized) ? 0 : 2)
                  : String(normalized)
          return (
            <div key={`${String(entry.name ?? idx)}-${idx}`} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-[2px]"
                  style={{ backgroundColor: entry.color || 'var(--primary)' }}
                />
                <span className="truncate">{String(entry.name ?? 'Value')}</span>
              </span>
              <span className="font-mono font-medium text-foreground tabular-nums">{formatted}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
