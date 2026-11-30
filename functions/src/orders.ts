import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { createOrder as createOrderCore } from './lib/createOrder.js'
import type { CreateOrderInput } from './lib/createOrder.js'
import { confirmOrder as confirmOrderCore } from './lib/confirmOrder.js'
import type { ConfirmOrderInput } from './lib/confirmOrder.js'
import { cancelOrder as cancelOrderCore } from './lib/cancelOrder.js'
import type { CancelOrderInput } from './lib/cancelOrder.js'
import { addOrderCost as addOrderCostCore } from './lib/addOrderCost.js'
import type { AddOrderCostInput } from './lib/addOrderCost.js'
import { requireRole } from './lib/roles.js'

export const createOrder = onCall<CreateOrderInput>(async (request) => {
  const callerRole = requireRole(request, 'staff')
  try {
    // appliedBy always comes from the authenticated request, never the
    // client's own payload — docs/SCHEMA.md §21 ("stored on the order with
    // who applied it") would mean nothing otherwise. callerRole likewise
    // always comes from this verified requireRole call, never the
    // client's payload — createOrder.ts uses it to enforce the staff
    // discount limit / below-cost rule server-side (docs/SCHEMA.md §22).
    const input = { ...(request.data ?? {}), appliedBy: request.auth!.uid, callerRole } as CreateOrderInput
    const result = await createOrderCore(getFirestore(), input)
    // docs/SCHEMA.md §22 — createOrder.ts's own return still carries each
    // line's unitCost (every pre-existing direct test call relies on
    // seeing it), but that response goes straight back over the wire to
    // whoever called this callable. A staff caller must never receive it
    // here either, not just off the public salesOrders doc — strip it for
    // anyone below manager.
    if (callerRole === 'staff') {
      return { ...result, lines: result.lines.map(({ unitCost, ...line }) => line) }
    }
    return result
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const confirmOrder = onCall<ConfirmOrderInput>(async (request) => {
  requireRole(request, 'staff')
  try {
    return await confirmOrderCore(getFirestore(), (request.data ?? {}) as ConfirmOrderInput)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

export const cancelOrder = onCall<CancelOrderInput>(async (request) => {
  requireRole(request, 'staff')
  try {
    // A client only ever cancels explicitly — note is never accepted from
    // the caller, so a client can't impersonate the auto-expiry sweep's note.
    const { orderId } = (request.data ?? {}) as CancelOrderInput
    return await cancelOrderCore(getFirestore(), { orderId })
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})

// docs/SCHEMA.md §22 role table: sale costs fall under "Any cost, margin,
// expense..." — manager+ only.
export const addOrderCost = onCall<AddOrderCostInput>(async (request) => {
  requireRole(request, 'manager')
  try {
    return await addOrderCostCore(getFirestore(), (request.data ?? {}) as AddOrderCostInput)
  } catch (err) {
    throw new HttpsError('failed-precondition', (err as Error).message)
  }
})
