import { AlertTriangle, CheckCircle2, Clock3, ShieldAlert, XCircle, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

type StatusVariant = 'success' | 'warning' | 'danger' | 'info' | 'default'

const STATUS_MAP: Record<string, { variant: StatusVariant; icon?: LucideIcon; label?: string }> = {
  completed: { variant: 'success', icon: CheckCircle2 },
  connected: { variant: 'success', icon: CheckCircle2 },
  live: { variant: 'success', icon: CheckCircle2, label: 'Live' },
  approved: { variant: 'success', icon: CheckCircle2 },
  rejected: { variant: 'danger', icon: ShieldAlert },
  failed: { variant: 'danger', icon: XCircle },
  error: { variant: 'danger', icon: XCircle },
  unavailable: { variant: 'danger', icon: XCircle },
  timeout: { variant: 'warning', icon: Clock3 },
  budget_exceeded: { variant: 'warning', icon: AlertTriangle, label: 'Budget exceeded' },
  degraded: { variant: 'warning', icon: AlertTriangle },
  clarification_required: { variant: 'warning', icon: AlertTriangle, label: 'Needs clarification' },
  cannot_answer: { variant: 'warning', icon: AlertTriangle, label: 'Cannot answer' },
  unsupported: { variant: 'warning', icon: AlertTriangle },
  mocked: { variant: 'warning', icon: AlertTriangle, label: 'Mocked' },
  unknown: { variant: 'default' },
  pending: { variant: 'info', icon: Clock3 },
  demo: { variant: 'info', label: 'Built-in demo' },
}

interface StatusBadgeProps {
  status: string
  label?: string
  showIcon?: boolean
  className?: string
}

export function StatusBadge({ status, label, showIcon = true, className }: StatusBadgeProps) {
  const key = status.toLowerCase()
  const config = STATUS_MAP[key] || { variant: 'default' as StatusVariant }
  const Icon = config.icon
  const text = label ?? config.label ?? status.replaceAll('_', ' ')

  return (
    <Badge
      data-slot="status-badge"
      variant={config.variant}
      className={cn('capitalize', className)}
    >
      {showIcon && Icon && <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />}
      <span>{text}</span>
    </Badge>
  )
}
