import type { ReactNode } from 'react'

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
        <input
          value={search ?? ''}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="input min-h-10 flex-1 basis-48 py-2 text-sm"
        />
      )}
      {children}
    </div>
  )
}
