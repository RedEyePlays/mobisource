import type { ReactNode } from 'react'

/** A short line plus the action that fixes it — used wherever a list has nothing to show. */
export default function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="empty-state flex flex-col items-center gap-3">
      <p>{message}</p>
      {action}
    </div>
  )
}
