import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export interface OverflowMenuItem {
  label: string
  onSelect: () => void
  disabled?: boolean
  danger?: boolean
}

/**
 * A "⋯" trigger that opens a small menu of secondary row actions, so a
 * row keeps exactly one primary button visible and everything else
 * tucked away instead of a wall of buttons per row.
 */
export default function OverflowMenu({ items, label = 'More actions' }: { items: OverflowMenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('mousedown', onClickOutside)
      document.removeEventListener('keydown', onEscape)
    }
  }, [open])

  if (items.length === 0) return null

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={label}
        aria-expanded={open}
        className="overflow-menu-trigger"
      >
        <DotsIcon />
      </button>
      {open && (
        <div className="overflow-menu-panel">
          {items.map((item, i) => (
            <button
              key={i}
              type="button"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false)
                item.onSelect()
              }}
              className={item.danger ? 'overflow-menu-item-danger' : 'overflow-menu-item'}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function DotsIcon(): ReactNode {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <circle cx="4" cy="10" r="1.6" />
      <circle cx="10" cy="10" r="1.6" />
      <circle cx="16" cy="10" r="1.6" />
    </svg>
  )
}
