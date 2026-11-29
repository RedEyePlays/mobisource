import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { intakeDonor as intakeDonorCore } from './lib/intakeDonor.js'
import type { DonorIntakeInput } from './lib/validateDonorIntake.js'

export const intakeDonor = onCall<DonorIntakeInput>(async (request) => {
  const token = request.auth?.token as Record<string, unknown> | undefined
  if (token?.staff !== true) {
    throw new HttpsError('permission-denied', 'Staff only.')
  }

  try {
    return await intakeDonorCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
