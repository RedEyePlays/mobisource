import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { receivePhoneBatch as receivePhoneBatchCore } from './lib/receivePhoneBatch.js'
import type { ReceivePhoneBatchInput } from './lib/receivePhoneBatch.js'

export const receivePhoneBatch = onCall<ReceivePhoneBatchInput>(async (request) => {
  const token = request.auth?.token as Record<string, unknown> | undefined
  if (token?.staff !== true) {
    throw new HttpsError('permission-denied', 'Staff only.')
  }

  try {
    return await receivePhoneBatchCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
