import { useEffect, useState } from 'react'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import Money from '../components/Money'
import { formatDate } from '../lib/labels'
import { OPENING_STOCK_REF, latestReceives } from './productFilters'
import type { BulkStock, Cents, StockMovement } from '../types'

interface ReceiveRow {
  movementId: string
  ref: string
  atMs: number
  qty: number
  unitCost: Cents
  note: string
  /** "Ali Wholesale · INV-4471", "Opening stock", or the bare ref if its receipt is gone. */
  source: string
}

/**
 * The fields of a bulkReceipts doc this view reads. `supplierName` is the
 * name snapshot newer receipts carry alongside `supplierId`; an older
 * receipt only has the free-text `supplier`.
 */
interface ReceiptHeader {
  supplier?: string
  supplierName?: string
  invoiceRef?: string
}

/**
 * The expanded view of a bulk SKU. Everyone sees qty and reorder point;
 * manager+ also sees the average landed cost and the last receipts —
 * stockMovements and bulkReceipts are manager-only collections
 * (firestore.rules), so they're never queried for staff.
 */
export default function BulkDetail({
  skuCode,
  bulk,
  avgLandedCost,
  showCost,
}: {
  skuCode: string
  bulk: BulkStock | undefined
  avgLandedCost: Cents | undefined
  showCost: boolean
}) {
  const [receives, setReceives] = useState<ReceiveRow[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!showCost) return
    let cancelled = false
    async function load() {
      try {
        // Two equality filters and no orderBy — served by single-field
        // indexes, so no composite index to deploy. A SKU's receives are
        // few, so sorting them here is cheap.
        const snap = await getDocs(
          query(collection(db, 'stockMovements'), where('skuCode', '==', skuCode), where('type', '==', 'receive')),
        )
        const latest = latestReceives(
          snap.docs.map((d) => {
            const m = d.data() as StockMovement
            return { ...m, atMs: m.at?.toMillis?.() ?? 0 }
          }),
        )
        const receiptIds = [...new Set(latest.map((m) => m.ref).filter((ref) => ref && ref !== OPENING_STOCK_REF))]
        const headers = new Map(
          await Promise.all(
            receiptIds.map(async (id) => {
              const r = await getDoc(doc(db, 'bulkReceipts', id))
              return [id, r.exists() ? (r.data() as ReceiptHeader) : null] as const
            }),
          ),
        )
        if (cancelled) return
        setReceives(
          latest.map((m) => {
            const header = headers.get(m.ref)
            const source =
              m.ref === OPENING_STOCK_REF
                ? 'Opening stock'
                : header
                  ? [header.supplierName ?? header.supplier, header.invoiceRef].filter(Boolean).join(' · ')
                  : m.ref
            return { movementId: m.movementId, ref: m.ref, atMs: m.atMs, qty: m.qty, unitCost: m.unitCost as Cents, note: m.note, source }
          }),
        )
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [skuCode, showCost])

  return (
    <div className="flex flex-col gap-3">
      <div className="bulk-facts">
        <p>
          <span>On hand</span>
          <b className="tabular-nums">{bulk?.qtyOnHand ?? 0}</b>
        </p>
        <p>
          <span>Reorder at</span>
          <b className="tabular-nums">{bulk?.reorderPoint ?? 0}</b>
        </p>
        {showCost && (
          <p>
            <span>Avg landed cost</span>
            <b>{avgLandedCost != null ? <Money amount={avgLandedCost} size="sm" /> : '—'}</b>
          </p>
        )}
        {bulk?.lastReceivedAt && (
          <p>
            <span>Last received</span>
            <b>{formatDate(bulk.lastReceivedAt.toDate())}</b>
          </p>
        )}
      </div>

      {showCost && (
        <div>
          <p className="eyebrow mb-1.5">Last receipts</p>
          {error ? (
            <p className="banner-danger">{error}</p>
          ) : !receives ? (
            <div className="loading-state py-3">
              <span className="spinner" />
              Loading…
            </div>
          ) : receives.length === 0 ? (
            <p className="text-[13px] text-ink-3">No receipts in the stock ledger yet.</p>
          ) : (
            <ul className="receive-list">
              {receives.map((r) => (
                <li key={r.movementId}>
                  <span className="w-16 shrink-0 text-ink-2">{formatDate(new Date(r.atMs))}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {r.source}
                    {r.note && <span className="text-ink-3"> · {r.note}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums text-ink-2">+{r.qty}</span>
                  <span className="w-20 shrink-0 text-right">
                    <Money amount={r.unitCost} size="sm" />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
