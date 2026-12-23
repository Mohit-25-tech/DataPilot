/** Shared CSS-variable-backed palette for Recharts visualizations (dark & light safe). */
export const CHART_SERIES_VARS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
] as const

export const CHART_GRID_STROKE = 'var(--border)'
export const CHART_TICK_STYLE = { fill: 'var(--muted)', fontSize: 11 }
