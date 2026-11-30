import { orderPayments } from './orderPayments'
import { skuDescription } from './skuDescription'
import type { Buyer, Cents, OrderDiscounts, Payment, SalesOrder, Sku } from '../types'
import type { ReceiptData } from './Receipt'

/**
 * Rebuilds a receipt from a stored, confirmed order — docs/SCHEMA.md §21.
 * The same data PosScreen.tsx builds right after charging, so a reprint
 * and the original receipt are built by the same code and always agree.
 * `cashChange` has no stored source (it's never persisted — see
 * confirmOrder.ts) and so is only ever passed by the live charge flow,
 * never reconstructable here.
 */
export function buildReceiptFromOrder(
  order: SalesOrder,
  buyer: Buyer,
  skuByCode: Map<string, Sku>,
  cashChange?: Cents,
): ReceiptData {
  if (!order.confirmedAt) {
    throw new Error('Only a confirmed order has a receipt.')
  }

  const payments: Payment[] = orderPayments(order)

  return {
    orderId: order.orderId,
    buyerName: buyer.name,
    payments,
    lines: order.lines.map((line) => {
      const sku = skuByCode.get(line.skuCode)
      return {
        skuCode: line.skuCode,
        label: sku ? skuDescription(sku) : line.skuCode,
        qty: line.qty,
        listUnitPrice: line.listUnitPrice,
        unitPrice: line.unitPrice,
      }
    }),
    subtotal: order.subtotal,
    tax: order.tax,
    taxRateBps: order.taxRateBps,
    total: order.total,
    confirmedAt: order.confirmedAt.toDate(),
    discounts: order.discounts as OrderDiscounts | undefined,
    cashChange,
  }
}
