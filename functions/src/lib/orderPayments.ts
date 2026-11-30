import { cents, type Cents, type Payment, type PaymentMethod } from './types.js'

// ---------------------------------------------------------------------------
// docs/SCHEMA.md §21 — the one place "what did this order actually get paid
// with" gets computed, shared by every reader of a possibly-old order:
// closeDay.ts (backend), the sales summary report and the receipt rebuild
// (both frontend, see src/pos/orderPayments.ts — duplicated for the same
// reason as Cents/resolveLinePrice, not imported across the
// frontend/functions deploy boundary).
//
// An order confirmed before `payments` existed has only `paymentMethod`
// (or null, for on-account) — this turns either shape into the same
// Payment[] so no caller ever has to special-case "old order" itself.
// ---------------------------------------------------------------------------

export interface OrderPaymentsInput {
  payments?: Payment[] | null
  paymentMethod: PaymentMethod | null
  total: Cents
}

export function orderPayments(order: OrderPaymentsInput): Payment[] {
  if (order.payments && order.payments.length > 0) {
    return order.payments
  }
  if (order.paymentMethod) {
    return [{ method: order.paymentMethod, amount: cents(order.total) }]
  }
  return []
}
