import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { intakeDonor as intakeDonorCore } from './lib/intakeDonor.js'
import { requireRole } from './lib/roles.js'
import type { DonorIntakeInput } from './lib/validateDonorIntake.js'

export const intakeDonor = onCall<DonorIntakeInput>(async (request) => {
  requireRole(request, 'staff')

  try {
    return await intakeDonorCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
