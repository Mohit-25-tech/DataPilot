import { cn } from '@/lib/utils'

interface DotGridProps {
  className?: string
}

/**
 * Subtle architectural dot grid backdrop inspired by React Bits DotGrid
 * (https://reactbits.dev/backgrounds/dot-grid — MIT + Commons Clause).
 * Pure CSS implementation for zero CPU overhead and instant static rendering.
 */
export function DotGrid({ className }: DotGridProps) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden [mask-image:radial-gradient(ellipse_75%_65%_at_50%_0%,#000_35%,transparent_100%)]',
        className,
      )}
    >
      <div
        className="h-full w-full opacity-55"
        style={{
          backgroundImage: 'radial-gradient(circle, color-mix(in srgb, var(--border-strong) 75%, transparent) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />
    </div>
  )
}
