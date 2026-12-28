import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createSku as createSkuCore,
  updateSku as updateSkuCore,
  deactivateSku as deactivateSkuCore,
  activateSku as activateSkuCore,
} from './lib/skus.js'
import type { CreateSkuInput, UpdateSkuInput, DeactivateSkuInput, ActivateSkuInput } from './lib/skus.js'
import { assignSkuNumbers as assignSkuNumbersCore } from './lib/assignSkuNumbers.js'
import { requireRole } from './lib/roles.js'

// docs/SCHEMA.md §22 role table: "SKUs: create and edit" is manager+ only
// — staff can view/print but not create or change a SKU.
export const createSku = onCall<CreateSkuInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await createSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateSku = onCall<UpdateSkuInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await updateSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const deactivateSku = onCall<DeactivateSkuInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await deactivateSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

// Same gate as deactivateSku — turning a SKU on or off is a catalog edit.
export const activateSku = onCall<ActivateSkuInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await activateSkuCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

/**
 * One-time backfill, per docs/SCHEMA.md §1 — idempotent, see
 * assignSkuNumbers.ts. Staff-level: it's an additive, idempotent
 * maintenance action on the SKU list (no cost data, doesn't change any
 * SKU's own content) triggered from the same "SKUs: view... print labels"
 * staff-level screen, not a create/edit action.
 */
export const assignSkuNumbers = onCall(async (request) => {
  requireRole(request, 'staff')
  try {
    return await assignSkuNumbersCore(getFirestore())
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
