'use client'

import type { LucideIcon } from 'lucide-react'
import { Info } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export interface KpiItem {
  label: string
  value: string
  detail?: string
  tooltip?: string
  icon?: LucideIcon
  tone?: 'default' | 'success' | 'warning' | 'danger'
}

const TONE_CLASSES: Record<NonNullable<KpiItem['tone']>, string> = {
  default: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
}

interface KpiStripProps {
  items: KpiItem[]
  className?: string
}

/** Hairline-divided compact KPI row that balances 2–5 metrics without orphan cards. */
export function KpiStrip({ items, className }: KpiStripProps) {
  const gridCols =
    items.length === 5
      ? 'sm:grid-cols-2 lg:grid-cols-5'
      : items.length === 3
        ? 'sm:grid-cols-3'
        : items.length === 2
          ? 'sm:grid-cols-2'
          : 'sm:grid-cols-2 xl:grid-cols-4'

  return (
    <section
      data-slot="kpi-strip"
      className={cn(
        'grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border',
        gridCols,
        className,
      )}
    >
      {items.map(item => {
        const Icon = item.icon
        return (
          <div key={item.label} className="flex min-w-0 flex-col justify-between bg-card px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {item.label}
                </span>
                {item.tooltip && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={`About ${item.label}`}
                        className="rounded text-muted-foreground/80 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        <Info className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{item.tooltip}</TooltipContent>
                  </Tooltip>
                )}
              </div>
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
            </div>
            <div className={cn('mt-3 metric-value truncate', TONE_CLASSES[item.tone || 'default'])}>
              {item.value}
            </div>
            {item.detail && <p className="mt-1 truncate text-xs text-muted-foreground">{item.detail}</p>}
          </div>
        )
      })}
    </section>
  )
}
