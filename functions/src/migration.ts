import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { migrateCostSplit as migrateCostSplitCore } from './lib/migrateCostSplit.js'
import { requireRole } from './lib/roles.js'

/**
 * One-time, owner-only backfill — docs/SCHEMA.md §22. Run once right after
 * deploying the cost/public doc split; safe to run again (a no-op once
 * nothing is left to migrate) and safe to re-run after an interruption.
 */
export const migrateCostSplit = onCall(async (request) => {
  requireRole(request, 'owner')
  try {
    return await migrateCostSplitCore(getFirestore())
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
