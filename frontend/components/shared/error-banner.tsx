import { AlertCircle, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface ErrorBannerProps {
  title?: string
  message: string
  onRetry?: () => void
  retryLabel?: string
  className?: string
}

export function ErrorBanner({
  title = 'Unable to complete request',
  message,
  onRetry,
  retryLabel = 'Retry',
  className,
}: ErrorBannerProps) {
  return (
    <div
      data-slot="error-banner"
      role="alert"
      className={cn(
        'flex flex-wrap items-start justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <p className="font-semibold text-foreground">{title}</p>
          <p className="leading-relaxed text-muted-foreground">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry} className="shrink-0">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {retryLabel}
        </Button>
      )}
    </div>
  )
}
