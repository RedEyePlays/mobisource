import type { Firestore } from 'firebase-admin/firestore'
import type { Sku } from './types.js'

const BATCH_SIZE = 400 // comfortably under Firestore's 500-writes-per-transaction limit

export interface AssignSkuNumbersResult {
  assigned: number
}

/**
 * One-time, staff-only backfill (docs/SCHEMA.md §1): numbers every existing
 * SKU that has none yet, in `skuCode` order, continuing from wherever
 * `counters/skuNumbers` already is. `createSku` assigns a number to every
 * SKU created from here on, so this only ever has work to do once, for
 * whatever existed before this feature shipped.
 *
 * Idempotent by construction, not by a separate "already ran" flag: it
 * queries for SKUs with no `skuNumber` and does nothing if there are none.
 * Processed in batches (not one giant transaction — a catalog can run into
 * the thousands, well past a single transaction's 500-write limit), each
 * batch its own transaction that re-reads the counter and re-checks each
 * of its SKUs fresh, so a doc numbered by an earlier (possibly partial)
 * run — or by a `createSku` racing concurrently — is simply skipped rather
 * than renumbered. Running this again after a full run finds nothing left
 * unnumbered and does nothing; running it again after an interrupted run
 * picks up exactly where it left off, continuing the same counter.
 */
export async function assignSkuNumbers(db: Firestore): Promise<AssignSkuNumbersResult> {
  const allSkus = await db.collection('skus').orderBy('skuCode').get()
  const unnumberedCodes = allSkus.docs
    .filter((doc) => (doc.data() as Sku).skuNumber == null)
    .map((doc) => doc.id)

  if (unnumberedCodes.length === 0) {
    return { assigned: 0 }
  }

  const counterRef = db.collection('counters').doc('skuNumbers')
  let assigned = 0

  for (let i = 0; i < unnumberedCodes.length; i += BATCH_SIZE) {
    const batchCodes = unnumberedCodes.slice(i, i + BATCH_SIZE)

    await db.runTransaction(async (tx) => {
      const skuRefs = batchCodes.map((code) => db.collection('skus').doc(code))
      const [counterSnap, ...skuSnaps] = await Promise.all([tx.get(counterRef), ...skuRefs.map((ref) => tx.get(ref))])

      let nextNumber = counterSnap.exists ? (counterSnap.data() as { last: number }).last + 1 : 10001

      skuSnaps.forEach((snap, j) => {
        if (!snap.exists) return // deleted between the initial query and this transaction
        const sku = snap.data() as Sku
        if (sku.skuNumber != null) return // already numbered by an earlier run or a concurrent createSku

        tx.update(skuRefs[j], { skuNumber: nextNumber })
        nextNumber += 1
        assigned += 1
      })

      tx.set(counterRef, { last: nextNumber - 1 })
    })
  }

  return { assigned }
}
