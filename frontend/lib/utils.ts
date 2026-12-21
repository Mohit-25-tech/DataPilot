import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)) }
export function formatNumber(value: number | null | undefined, digits = 0) {
  return value == null ? 'Unavailable' : new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value)
}
