import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { recordExpense as recordExpenseCore } from './lib/recordExpense.js'
import type { RecordExpenseInput } from './lib/recordExpense.js'
import { requireRole } from './lib/roles.js'

export const recordExpense = onCall<RecordExpenseInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await recordExpenseCore(getFirestore(), (request.data ?? {}) as RecordExpenseInput)
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
