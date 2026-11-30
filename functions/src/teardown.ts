import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { teardownDonor } from './lib/teardownDonor.js'
import { requireRole } from './lib/roles.js'
import type { TeardownDonorInput } from './lib/teardownDonor.js'

export const performTeardown = onCall<Partial<TeardownDonorInput>>(async (request) => {
  requireRole(request, 'staff')

  try {
    return await teardownDonor(getFirestore(), (request.data ?? {}) as TeardownDonorInput)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
