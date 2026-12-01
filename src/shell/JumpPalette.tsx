import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { IconSearch } from '../components/icons'

export interface JumpTarget {
  key: string
  label: string
  group: string
  icon: () => ReactNode
}

/** ⌘K / Ctrl+K — jump to a page by name. Pages only; no search over data. */
export default function JumpPalette({
  targets,
  onJump,
  onClose,
}: {
  targets: JumpTarget[]
  onJump: (key: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return targets
    return targets.filter((t) => t.label.toLowerCase().includes(needle) || t.group.toLowerCase().includes(needle))
  }, [q, targets])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    setActive(0)
  }, [q])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, matches.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && matches[active]) {
      e.preventDefault()
      onJump(matches[active].key)
    }
  }

  return (
    <>
      <div className="overlay-backdrop" onClick={onClose} />
      <div className="palette" role="dialog" aria-modal="true" aria-label="Jump to page" onKeyDown={onKeyDown}>
        <div className="flex items-center gap-2 pl-4 text-ink-3">
          <IconSearch />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Jump to a page…"
            className="palette-input border-b-0 pl-1"
            aria-label="Jump to a page"
          />
          <span className="kbd mr-3">Esc</span>
        </div>
        <div className="max-h-[50vh] overflow-y-auto border-t border-line-2 py-1">
          {matches.length === 0 ? (
            <p className="px-4 py-3 text-ink-3">No page matches “{q}”.</p>
          ) : (
            matches.map((t, i) => (
              <button
                key={t.key}
                className={i === active ? 'palette-item-on' : 'palette-item'}
                onMouseEnter={() => setActive(i)}
                onClick={() => onJump(t.key)}
              >
                <t.icon />
                <span className="flex-1">{t.label}</span>
                <span className="text-[12px] text-ink-3">{t.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </>
  )
}
