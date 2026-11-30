import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import type { SalesOrder, SalesOrderLineCosts, StockItem, StockMovement } from './types.js'

export interface CancelOrderInput {
  orderId: string
  /** Free-text audit note — distinguishes a person's explicit cancel from the auto-expiry sweep (expireStaleQuotes.ts), which passes its own. */
  note?: string
}

export interface CancelOrderResult {
  orderId: string
  status: 'cancelled'
}

/**
 * Cancels a still-quoted order: releases every reserved serialized item
 * back to inStock and writes a 'release' movement per item — nothing about
 * stock changes silently. A bulk line needs no release: createOrder never
 * decrements bulkStock at quote time (only a soft, point-in-time
 * availability check — see createOrder.ts), so there's nothing held to let
 * go of.
 *
 * Only a 'quoted' order can be cancelled — a confirmed sale is reversed
 * through a return (processReturn.ts), not a cancellation.
 */
export async function cancelOrder(
  db: Firestore,
  { orderId, note = 'quote cancelled' }: CancelOrderInput,
): Promise<CancelOrderResult> {
  if (!orderId) {
    throw new Error('orderId is required.')
  }

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('salesOrders').doc(orderId)
    const orderSnap = await tx.get(orderRef)
    if (!orderSnap.exists) {
      throw new Error(`Order not found: ${orderId}`)
    }
    const order = orderSnap.data() as SalesOrder
    if (order.status !== 'quoted') {
      throw new Error(`Order status is '${order.status}', expected 'quoted'.`)
    }

    // Indexes (not just filtered entries) — lineCosts below is a parallel
    // array over the *full* order.lines, same order/length (docs/SCHEMA.md
    // §22), so a filtered line's own unitCost is looked up by its original
    // index, not its position in this filtered array.
    const itemLineIndexes = order.lines
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => line.itemId != null)
    const itemLines = itemLineIndexes.map(({ line }) => line)
    const itemRefs = itemLines.map((line) => db.collection('stockItems').doc(line.itemId as string))

    const lineCostsRef = db.collection('salesOrderLineCosts').doc(orderId)
    const [itemSnaps, lineCostsSnap] = await Promise.all([
      Promise.all(itemRefs.map((ref) => tx.get(ref))),
      tx.get(lineCostsRef),
    ])
    if (!lineCostsSnap.exists) {
      throw new Error(`salesOrderLineCosts not found: ${orderId}`)
    }
    const lineCosts = (lineCostsSnap.data() as SalesOrderLineCosts).lineCosts

    itemSnaps.forEach((snap, i) => {
      const line = itemLines[i]
      if (!snap.exists) {
        throw new Error(`stockItem not found: ${line.itemId}`)
      }
      const item = snap.data() as StockItem
      if (item.status !== 'reserved') {
        throw new Error(`stockItem ${line.itemId} is '${item.status}', expected 'reserved'.`)
      }
    })

    itemLines.forEach((line, i) => {
      tx.update(itemRefs[i], { status: 'inStock' } satisfies WithFieldValue<Pick<StockItem, 'status'>>)

      const movementRef = db.collection('stockMovements').doc()
      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRef.id,
        at: FieldValue.serverTimestamp(),
        type: 'release',
        skuCode: line.skuCode,
        itemId: line.itemId as string,
        qty: 1,
        unitCost: lineCosts[itemLineIndexes[i].i],
        ref: orderId,
        brand: 'mobisource',
        note,
      }
      tx.set(movementRef, movement)
    })

    tx.update(orderRef, { status: 'cancelled' } satisfies WithFieldValue<Pick<SalesOrder, 'status'>>)

    return { orderId, status: 'cancelled' as const }
  })
}
