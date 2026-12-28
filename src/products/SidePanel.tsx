import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { TopBarContext } from '../shell/topBar'
import { IconClose } from '../components/icons'

/**
 * A right-hand panel over the Products page (full-screen sheet on a
 * phone). Forms rendered inside keep their own PageHeader, which renders
 * in place here instead of portalling into the shell's top bar — the
 * page behind keeps its own title and actions.
 */
export default function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="overlay-backdrop" onClick={onClose} />
      <aside className="side-panel" role="dialog" aria-modal="true" aria-label={label}>
        <button onClick={onClose} className="side-panel-close overflow-menu-trigger" aria-label="Close">
          <IconClose />
        </button>
        <TopBarContext.Provider value={null}>{children}</TopBarContext.Provider>
      </aside>
    </>
  )
}
