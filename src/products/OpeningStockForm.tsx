import type { Sku } from '../types'

/**
 * Opening stock entry (manager+), rendered inside the Products page's side
 * panel. Placeholder — the real form lands in a following commit.
 */
export default function OpeningStockForm(_props: {
  /** The loaded catalog; the form offers only its active bulk SKUs. */
  skus: Sku[]
  /** Bulk SKUs selected on the Products page when the action was opened. */
  initialSkuCodes?: string[]
  onClose: () => void
  /** Called after a successful submission so the page can refresh counts. */
  onDone: () => void
}) {
  return null
}
