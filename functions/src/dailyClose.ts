import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { closeDay as closeDayCore } from './lib/closeDay.js'
import type { CloseDayInput } from './lib/closeDay.js'
import { requireRole } from './lib/roles.js'

export const closeDay = onCall<CloseDayInput>(async (request) => {
  requireRole(request, 'staff')
  try {
    return await closeDayCore(getFirestore(), (request.data ?? {}) as CloseDayInput)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
