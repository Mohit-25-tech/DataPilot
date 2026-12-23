import { cn } from '@/lib/utils'

interface BrandLogoProps {
  className?: string
  showWordmark?: boolean
  size?: 'sm' | 'md'
}

export function BrandLogo({ className, showWordmark = true, size = 'md' }: BrandLogoProps) {
  const iconBox = size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-8 w-8 rounded-md'
  const svgSize = size === 'sm' ? 15 : 17

  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <span
        className={cn(
          'grid shrink-0 place-items-center border border-primary/40 bg-primary text-primary-foreground',
          iconBox,
        )}
        aria-hidden="true"
      >
        <svg width={svgSize} height={svgSize} viewBox="0 0 20 20" fill="none">
          <rect x="2.5" y="10.5" width="3.2" height="7" rx="1" fill="currentColor" opacity="0.72" />
          <rect x="8.4" y="6.5" width="3.2" height="11" rx="1" fill="currentColor" />
          <rect x="14.3" y="2.5" width="3.2" height="15" rx="1" fill="currentColor" opacity="0.88" />
        </svg>
      </span>
      {showWordmark && (
        <span className={cn('font-semibold tracking-[-0.03em] text-foreground', size === 'sm' ? 'text-sm' : 'text-[15px]')}>
          DataPilot
        </span>
      )}
    </span>
  )
}
