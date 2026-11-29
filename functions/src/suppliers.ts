import type { CallableRequest } from 'firebase-functions/v2/https'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createSupplier as createSupplierCore,
  updateSupplier as updateSupplierCore,
} from './lib/suppliers.js'
import type { CreateSupplierInput, UpdateSupplierInput } from './lib/suppliers.js'

function requireStaff(request: CallableRequest<unknown>): void {
  const token = request.auth?.token as Record<string, unknown> | undefined
  if (token?.staff !== true) {
    throw new HttpsError('permission-denied', 'Staff only.')
  }
}

export const createSupplier = onCall<CreateSupplierInput>(async (request) => {
  requireStaff(request)
  try {
    return await createSupplierCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateSupplier = onCall<UpdateSupplierInput>(async (request) => {
  requireStaff(request)
  try {
    return await updateSupplierCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
