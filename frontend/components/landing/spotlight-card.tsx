'use client'

import { useState, type MouseEvent, type ReactNode } from 'react'
import { useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils'

interface SpotlightCardProps {
  children: ReactNode
  className?: string
}

/**
 * Subtle cursor-tracking edge light inspired by React Bits SpotlightCard
 * (https://reactbits.dev/components/spotlight-card — MIT + Commons Clause).
 * Restrained opacity (<= 8%) with zero impact on text contrast or keyboard focus.
 */
export function SpotlightCard({ children, className }: SpotlightCardProps) {
  const reduced = useReducedMotion()
  const [coords, setCoords] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  })

  function handleMove(event: MouseEvent<HTMLDivElement>) {
    if (reduced) return
    const rect = event.currentTarget.getBoundingClientRect()
    setCoords({ x: event.clientX - rect.left, y: event.clientY - rect.top, visible: true })
  }

  return (
    <div
      onMouseMove={handleMove}
      onMouseLeave={() => setCoords(previous => ({ ...previous, visible: false }))}
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-card transition-colors duration-150 hover:border-border-strong',
        className,
      )}
    >
      {!reduced && coords.visible && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{
            background: `radial-gradient(360px circle at ${coords.x}px ${coords.y}px, color-mix(in srgb, var(--primary) 8%, transparent), transparent 65%)`,
          }}
        />
      )}
      <div className="relative z-10 h-full">{children}</div>
    </div>
  )
}
