import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import {
  addTaxRate as addTaxRateCore,
  updateBusinessConfig as updateBusinessConfigCore,
  updateSalesConfig as updateSalesConfigCore,
} from './lib/updateConfig.js'
import type { AddTaxRateInput, UpdateBusinessConfigInput, UpdateSalesConfigInput } from './lib/updateConfig.js'
import { requireRole } from './lib/roles.js'

// docs/SCHEMA.md §22 role table: "Settings: business, tax, users" is
// owner-only. Every callable here requires 'owner'.

export const updateBusinessConfig = onCall<UpdateBusinessConfigInput>(async (request) => {
  requireRole(request, 'owner')
  try {
    return await updateBusinessConfigCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const addTaxRate = onCall<AddTaxRateInput>(async (request) => {
  requireRole(request, 'owner')
  try {
    return await addTaxRateCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})

export const updateSalesConfig = onCall<UpdateSalesConfigInput>(async (request) => {
  requireRole(request, 'owner')
  try {
    return await updateSalesConfigCore(getFirestore(), request.data ?? {})
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message)
  }
})
