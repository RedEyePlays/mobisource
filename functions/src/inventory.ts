import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { adjustStock as adjustStockCore } from './lib/adjustStock.js'
import type { AdjustStockInput } from './lib/adjustStock.js'
import { requireRole } from './lib/roles.js'

export const adjustStock = onCall<AdjustStockInput>(async (request) => {
  requireRole(request, 'staff')
  try {
    return await adjustStockCore(getFirestore(), (request.data ?? {}) as AdjustStockInput)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
