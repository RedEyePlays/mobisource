import type { Cents } from '../types'

/** CAD cents → "$1,414.25", with thousands separators and a leading "-" for negatives. */
export function formatMoney(amount: Cents): string {
  const sign = amount < 0 ? '-' : ''
  const dollars = Math.abs(amount) / 100
  return `${sign}$${dollars.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const SIZE_CLASS = {
  hero: 'num-hero',
  lg: 'num-lg',
  md: 'num-md',
  sm: 'num-sm',
} as const

/**
 * Renders a CAD amount with the app's shared numeric styling (tabular
 * figures, consistent weight) — the one place every screen formats money,
 * so "$1,414.25" vs "$1414.25" is never a per-screen decision.
 */
export default function Money({
  amount,
  size = 'md',
  className = '',
}: {
  amount: Cents
  size?: keyof typeof SIZE_CLASS
  className?: string
}) {
  return (
    <span className={`${SIZE_CLASS[size]} ${amount < 0 ? 'text-danger' : ''} ${className}`.trim()}>
      {formatMoney(amount)}
    </span>
  )
}
