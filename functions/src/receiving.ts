import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { receiveBulkShipment as receiveBulkShipmentCore } from './lib/receiveBulkShipment.js'
import type { ReceiveBulkShipmentInput } from './lib/receiveBulkShipment.js'
import { applyReceiptShipping as applyReceiptShippingCore } from './lib/applyReceiptShipping.js'
import type { ApplyReceiptShippingInput } from './lib/applyReceiptShipping.js'
import { addOpeningStock as addOpeningStockCore } from './lib/addOpeningStock.js'
import type { AddOpeningStockInput } from './lib/addOpeningStock.js'
import { requireRole } from './lib/roles.js'

export const receiveBulkShipment = onCall<ReceiveBulkShipmentInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await receiveBulkShipmentCore(getFirestore(), request.data)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const applyReceiptShipping = onCall<ApplyReceiptShippingInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await applyReceiptShippingCore(getFirestore(), request.data)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

/** docs/SCHEMA.md §7 — stock already on the shelf with no invoice. Manager and owner only. */
export const addOpeningStock = onCall<AddOpeningStockInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await addOpeningStockCore(getFirestore(), request.data)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
