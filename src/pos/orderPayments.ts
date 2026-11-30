import { cents } from '../types'
import type { Cents, Payment, PaymentMethod } from '../types'

// ---------------------------------------------------------------------------
// Mirrors functions/src/lib/orderPayments.ts — duplicated rather than
// imported, same reasoning as resolveLinePrice.ts (the frontend bundle and
// the functions codebase are deployed independently). Shared by the sales
// summary report and the receipt rebuild (reprint).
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
