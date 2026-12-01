import { useEffect, useRef, useState } from 'react'
import { IconClose, IconPlus } from '../components/icons'

export interface FilterOption {
  value: string
  label: string
}

/**
 * A list filter as a pill (docs/design/mobisource-ui-reference.html,
 * Inventory): dashed "+ Label" when unset, solid "Label: Value ×" when set.
 * Clicking opens a small menu of options; × clears.
 */
export default function FilterPill({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string | null
  options: FilterOption[]
  onChange: (value: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = options.find((o) => o.value === value)

  return (
    <div className="relative" ref={ref}>
      {current ? (
        <span className="pill-set">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
            {label}: <b>{current.label}</b>
          </button>
          <button type="button" onClick={() => onChange(null)} aria-label={`Clear ${label} filter`} className="text-ink-3 hover:text-ink">
            <IconClose size={13} />
          </button>
        </span>
      ) : (
        <button type="button" className="pill" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
          <IconPlus size={13} />
          {label}
        </button>
      )}
      {open && (
        <div className="pill-menu" role="menu">
          {options.map((o) => (
            <button
              key={o.value}
              role="menuitemradio"
              aria-checked={o.value === value}
              className={o.value === value ? 'font-semibold' : ''}
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
