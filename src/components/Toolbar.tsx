import type { ReactNode } from 'react'
import { IconSearch } from './icons'

/** Search box + filter controls atop a list, laid out consistently everywhere. */
export default function Toolbar({
  search,
  onSearchChange,
  searchPlaceholder = 'Search…',
  children,
}: {
  search?: string
  onSearchChange?: (value: string) => void
  searchPlaceholder?: string
  children?: ReactNode
}) {
  return (
    <div className="toolbar">
      {onSearchChange && (
        <label className="search-field basis-full sm:basis-auto">
          <IconSearch />
          <input
            value={search ?? ''}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </label>
      )}
      {children}
    </div>
  )
}
