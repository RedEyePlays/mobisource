import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'

const BATCH_SIZE = 200 // 2 writes/doc at most -> 400/transaction, comfortably under Firestore's 500-write limit

export interface MigrateCostSplitResult {
  stockItems: number
  bulkStock: number
  donors: number
  teardowns: number
  phoneBatches: number
  salesOrders: number
}

/**
 * Moves a fixed set of fields off every doc in `publicCollection` that
 * still carries them, onto the matching doc (same id) in `costCollection`
 * — docs/SCHEMA.md §22's cost/public split, for a doc that predates this
 * PR. `requiredField` is one field guaranteed present on every
 * pre-migration doc (they were all written together, in the same
 * transaction, by whatever callable created the doc) — used only to
 * detect "not yet migrated"; `allFields` is the full set actually moved,
 * which can include fields that are legitimately `null` (so `.get()`'s
 * `undefined` vs `null` distinction, not truthiness, decides whether a
 * field is still present pre-migration).
 *
 * Idempotent and safe to interrupt, the same way as assignSkuNumbers.ts:
 * processed in batches, each batch its own transaction that re-reads
 * every doc fresh and skips any that's already missing `requiredField`
 * (migrated by an earlier run, or never had it to begin with). A second
 * full run finds nothing left and does nothing; a run that gets
 * interrupted partway just leaves the remaining docs for the next run to
 * pick up — nothing is ever partially migrated, since each transaction
 * either fully commits or fully fails.
 */
async function migrateSimple(
  db: Firestore,
  publicCollection: string,
  costCollection: string,
  requiredField: string,
  allFields: readonly string[],
): Promise<number> {
  const snap = await db.collection(publicCollection).get()
  const candidates = snap.docs.filter((doc) => doc.get(requiredField) !== undefined)
  if (candidates.length === 0) return 0

  let migrated = 0
  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const chunk = candidates.slice(i, i + BATCH_SIZE)
    await db.runTransaction(async (tx) => {
      const refs = chunk.map((doc) => db.collection(publicCollection).doc(doc.id))
      const freshSnaps = await Promise.all(refs.map((ref) => tx.get(ref)))

      freshSnaps.forEach((freshSnap: DocumentSnapshot, j) => {
        if (!freshSnap.exists || freshSnap.get(requiredField) === undefined) return // already migrated

        const costFields: Record<string, unknown> = {}
        const clearFields: Record<string, unknown> = {}
        for (const field of allFields) {
          costFields[field] = freshSnap.get(field) ?? null
          clearFields[field] = FieldValue.delete()
        }
        tx.set(db.collection(costCollection).doc(freshSnap.id), costFields, { merge: true })
        tx.update(refs[j], clearFields)
        migrated += 1
      })
    })
  }
  return migrated
}

/**
 * Same idea as migrateSimple, but for salesOrders — the moved field
 * (unitCost) sits inside each line of the `lines` array rather than
 * directly on the doc, so it moves to `salesOrderLineCosts/{orderId}` as
 * a parallel `lineCosts[]` array, same index/order as `lines`, rather
 * than a flat set of fields.
 */
async function migrateSalesOrders(db: Firestore): Promise<number> {
  function lines(doc: DocumentSnapshot): Record<string, unknown>[] | null {
    const raw = doc.get('lines')
    return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : null
  }
  function hasLegacyCost(doc: DocumentSnapshot): boolean {
    return lines(doc)?.some((line) => line.unitCost !== undefined) ?? false
  }

  const snap = await db.collection('salesOrders').get()
  const candidates = snap.docs.filter(hasLegacyCost)
  if (candidates.length === 0) return 0

  let migrated = 0
  for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
    const chunk = candidates.slice(i, i + BATCH_SIZE)
    await db.runTransaction(async (tx) => {
      const refs = chunk.map((doc) => db.collection('salesOrders').doc(doc.id))
      const freshSnaps = await Promise.all(refs.map((ref) => tx.get(ref)))

      freshSnaps.forEach((freshSnap, j) => {
        if (!freshSnap.exists || !hasLegacyCost(freshSnap)) return // already migrated
        const freshLines = lines(freshSnap) as Record<string, unknown>[]

        const lineCosts = freshLines.map((line) => line.unitCost)
        const strippedLines = freshLines.map((line) => {
          const { unitCost, ...rest } = line
          return rest
        })
        tx.set(db.collection('salesOrderLineCosts').doc(freshSnap.id), { lineCosts }, { merge: true })
        tx.update(refs[j], { lines: strippedLines })
        migrated += 1
      })
    })
  }
  return migrated
}

/**
 * One-time, owner-only backfill (docs/SCHEMA.md §22): moves every
 * pre-existing public doc's embedded cost field(s) onto its sibling cost
 * doc, for every collection this PR split. Every writer callable already
 * writes the new, split layout from the moment this PR deploys — this
 * only ever has work to do for data that predates the deploy.
 *
 * Run this immediately after deploying: until it completes, a
 * pre-existing doc that still carries its legacy cost field is readable
 * to whatever role could already read that collection under the old
 * rules, same as before this PR — the new rules can't filter a field out
 * of a document that still has it. New docs are never affected; the gap
 * only ever covers pre-existing records, and it closes the moment this
 * finishes running (which can be done as the very next deploy step,
 * safe to re-run, safe if it's interrupted partway).
 */
export async function migrateCostSplit(db: Firestore): Promise<MigrateCostSplitResult> {
  const [stockItems, bulkStock, donors, teardowns, phoneBatches, salesOrders] = await Promise.all([
    migrateSimple(db, 'stockItems', 'stockItemCosts', 'allocatedCost', ['allocatedCost']),
    migrateSimple(db, 'bulkStock', 'bulkStockCosts', 'avgLandedCost', ['avgLandedCost']),
    migrateSimple(db, 'donors', 'donorCosts', 'purchaseCost', [
      'purchaseCost',
      'purchaseCurrency',
      'fxRateUsed',
      'resoldPrice',
      'resoldDate',
    ]),
    migrateSimple(db, 'teardowns', 'teardownCosts', 'donorCost', ['donorCost', 'allocations', 'costCheck']),
    migrateSimple(db, 'phoneBatches', 'phoneBatchCosts', 'totalPaid', ['totalPaid', 'totalCAD', 'fxRate']),
    migrateSalesOrders(db),
  ])

  return { stockItems, bulkStock, donors, teardowns, phoneBatches, salesOrders }
}
