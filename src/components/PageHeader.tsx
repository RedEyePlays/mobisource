import { useContext } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { TopBarContext } from '../shell/topBar'

/**
 * The thin top bar every page shares: title, an optional muted one-line
 * summary, and the page's actions on the right. Rendered into the shell's
 * top bar (App.tsx) rather than in the page body, so every screen gets the
 * same header without each one laying it out.
 */
export default function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
}) {
  const slot = useContext(TopBarContext)
  const content = (
    <>
      <h1 className="page-title shrink-0">{title}</h1>
      {subtitle && <span className="topbar-summary hidden min-w-0 sm:inline">· {subtitle}</span>}
      <div className="flex-1" />
      {action && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div>}
    </>
  )
  if (slot) return createPortal(content, slot)
  return <div className="page-header">{content}</div>
}
