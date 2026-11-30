import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { receivePhoneBatch as receivePhoneBatchCore } from './lib/receivePhoneBatch.js'
import { requireRole } from './lib/roles.js'
import type { ReceivePhoneBatchInput } from './lib/receivePhoneBatch.js'

// docs/SCHEMA.md §22 role table: "Phone batches, bulk receiving, returns,
// wholesale orders" are manager+ only — staff never receives a batch.
export const receivePhoneBatch = onCall<ReceivePhoneBatchInput>(async (request) => {
  requireRole(request, 'manager')

  try {
    return await receivePhoneBatchCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
