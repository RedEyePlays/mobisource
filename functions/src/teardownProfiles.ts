import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createTeardownProfile as createTeardownProfileCore,
  updateTeardownProfile as updateTeardownProfileCore,
  deleteTeardownProfile as deleteTeardownProfileCore,
} from './lib/teardownProfiles.js'
import type {
  CreateTeardownProfileInput,
  UpdateTeardownProfileInput,
  DeleteTeardownProfileInput,
} from './lib/teardownProfiles.js'
import { requireRole } from './lib/roles.js'

export const createTeardownProfile = onCall<CreateTeardownProfileInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await createTeardownProfileCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateTeardownProfile = onCall<UpdateTeardownProfileInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await updateTeardownProfileCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const deleteTeardownProfile = onCall<DeleteTeardownProfileInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await deleteTeardownProfileCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
