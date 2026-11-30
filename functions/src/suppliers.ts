import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  createSupplier as createSupplierCore,
  updateSupplier as updateSupplierCore,
} from './lib/suppliers.js'
import type { CreateSupplierInput, UpdateSupplierInput } from './lib/suppliers.js'
import { requireRole } from './lib/roles.js'

export const createSupplier = onCall<CreateSupplierInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await createSupplierCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateSupplier = onCall<UpdateSupplierInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await updateSupplierCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
