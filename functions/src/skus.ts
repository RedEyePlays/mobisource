import type { CallableRequest } from 'firebase-functions/v2/https'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createSku as createSkuCore,
  updateSku as updateSkuCore,
  deactivateSku as deactivateSkuCore,
} from './lib/skus.js'
import type { CreateSkuInput, UpdateSkuInput, DeactivateSkuInput } from './lib/skus.js'
import { assignSkuNumbers as assignSkuNumbersCore } from './lib/assignSkuNumbers.js'

function requireStaff(request: CallableRequest<unknown>): void {
  const token = request.auth?.token as Record<string, unknown> | undefined
  if (token?.staff !== true) {
    throw new HttpsError('permission-denied', 'Staff only.')
  }
}

export const createSku = onCall<CreateSkuInput>(async (request) => {
  requireStaff(request)
  try {
    return await createSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateSku = onCall<UpdateSkuInput>(async (request) => {
  requireStaff(request)
  try {
    return await updateSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const deactivateSku = onCall<DeactivateSkuInput>(async (request) => {
  requireStaff(request)
  try {
    return await deactivateSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

/** One-time backfill, per docs/SCHEMA.md §1 — idempotent, see assignSkuNumbers.ts. */
export const assignSkuNumbers = onCall(async (request) => {
  requireStaff(request)
  try {
    return await assignSkuNumbersCore(getFirestore())
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
