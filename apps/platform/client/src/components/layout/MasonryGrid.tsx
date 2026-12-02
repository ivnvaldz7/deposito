import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface MasonryGridProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
}

/**
 * For collections whose cards can have different heights. The responsive
 * `columns-*` class stays at the call site so each section controls when it
 * gains additional columns.
 */
export function MasonryGrid({ children, className, ...props }: MasonryGridProps) {
  return (
    <div className={cn('masonry-grid', className)} {...props}>
      {children}
    </div>
  )
}
