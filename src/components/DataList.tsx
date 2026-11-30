import type { ReactNode } from 'react'
import EmptyState from './EmptyState'

export interface DataListColumn<T> {
  key: string
  header: string
  cell: (row: T) => ReactNode
  /** Extra classes on the desktop <td> (e.g. "num-md" to right-align a number column visually). */
  className?: string
  /** This column's cell doubles as the phone card's title line (exactly one column should set this). */
  cardTitle?: boolean
  /** Shown as a muted line directly under the title on a phone card. */
  cardSubtitle?: boolean
  /** Desktop-table-only — omitted from the phone card body (still fine to also be cardTitle/cardSubtitle). */
  hideOnCard?: boolean
}

/**
 * Renders as a table on desktop and a stacked card per row on phones —
 * the same data, laid out so nothing ever needs to scroll sideways.
 * Every list screen in the app uses this instead of its own `<table>`.
 */
export default function DataList<T>({
  items,
  getRowKey,
  columns,
  actions,
  loading = false,
  emptyMessage = 'Nothing here yet.',
  emptyAction,
}: {
  items: T[]
  getRowKey: (row: T) => string
  columns: DataListColumn<T>[]
  /** Row actions — a primary button plus an OverflowMenu, typically. */
  actions?: (row: T) => ReactNode
  loading?: boolean
  emptyMessage?: string
  emptyAction?: ReactNode
}) {
  if (loading) {
    return (
      <div className="loading-state">
        <span className="spinner" />
        Loading…
      </div>
    )
  }

  if (items.length === 0) {
    return <EmptyState message={emptyMessage} action={emptyAction} />
  }

  const titleColumn = columns.find((c) => c.cardTitle)
  const subtitleColumn = columns.find((c) => c.cardSubtitle)
  const cardBodyColumns = columns.filter((c) => !c.cardTitle && !c.cardSubtitle && !c.hideOnCard)

  return (
    <>
      {/* Phone: stacked cards, no table markup at all. */}
      <div className="flex flex-col gap-3 sm:hidden">
        {items.map((row) => (
          <div key={getRowKey(row)} className="data-card">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {titleColumn && <p className="truncate text-base font-semibold">{titleColumn.cell(row)}</p>}
                {subtitleColumn && (
                  <p className="text-muted truncate text-sm">{subtitleColumn.cell(row)}</p>
                )}
              </div>
              {actions && <div className="shrink-0">{actions(row)}</div>}
            </div>
            {cardBodyColumns.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-slate-100 pt-2 dark:border-slate-800/80">
                {cardBodyColumns.map((col) => (
                  <div key={col.key} className="data-card-row">
                    <span className="text-muted">{col.header}</span>
                    <span>{col.cell(row)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Desktop: a normal table. */}
      <div className="hidden sm:block">
        <div className="table-wrap">
          <table className="table-base">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col.key}>{col.header}</th>
                ))}
                {actions && <th></th>}
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={getRowKey(row)}>
                  {columns.map((col) => (
                    <td key={col.key} className={col.className}>
                      {col.cell(row)}
                    </td>
                  ))}
                  {actions && <td className="text-right">{actions(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
