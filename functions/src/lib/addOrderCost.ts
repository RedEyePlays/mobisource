import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { cents, foreignCents } from './types.js'
import type { Cents, OrderCost, OrderCostType, PurchaseCurrency, SalesOrder } from './types.js'

const COST_TYPES: readonly OrderCostType[] = ['shipping', 'courier', 'paymentFee', 'other']
const REALIZED_ORDER_STATUSES: readonly SalesOrder['status'][] = ['confirmed', 'shipped', 'paid']

export interface AddOrderCostInput {
  orderId: string
  type: unknown
  /** 'CAD' | 'USD'. Defaults to 'CAD'. */
  currency?: unknown
  /** Integer cents, in `currency`'s own currency. May be negative — a correction is a new negative entry, never an edit to an earlier one (CLAUDE.md rule 4). */
  amount: unknown
  note?: unknown
}

export interface AddOrderCostResult {
  costId: string
  amountCAD: Cents
}

function parseType(raw: unknown): OrderCostType {
  if (!(COST_TYPES as readonly string[]).includes(raw as string)) {
    throw new Error(`type must be one of ${COST_TYPES.join(', ')}.`)
  }
  return raw as OrderCostType
}

function parseCurrency(raw: unknown): PurchaseCurrency {
  if (raw == null) return 'CAD'
  if (raw !== 'CAD' && raw !== 'USD') {
    throw new Error("currency must be 'CAD' or 'USD'.")
  }
  return raw
}

function parseAmount(raw: unknown): number {
  if (!Number.isInteger(raw)) {
    throw new Error('amount must be an integer (cents) — negative for a correction.')
  }
  return raw as number
}

/**
 * Adds one cost entry (shipping, courier, payment fee, other) to a
 * confirmed/shipped/paid order — never a quoted or cancelled one, since a
 * cost only exists once a sale actually happened. Costs usually arrive
 * after confirm (a courier invoice, a PayPal fee statement), which is
 * exactly why this is its own callable rather than part of confirmOrder.
 *
 * Append-only, like stockMovements (docs/SCHEMA.md §4): a correction is a
 * new entry with a negative amount, never an edit to an earlier one.
 *
 * A USD-denominated cost converts to CAD at the order's own frozen
 * fxRate — the same rate its sale was converted at, never "today's" —
 * which means a USD cost can only be added to a USD order: a CAD order
 * has no frozen rate to convert at.
 */
export async function addOrderCost(
  db: Firestore,
  { orderId, type, currency: rawCurrency, amount: rawAmount, note }: AddOrderCostInput,
): Promise<AddOrderCostResult> {
  if (!orderId) {
    throw new Error('orderId is required.')
  }
  const costType = parseType(type)
  const currency = parseCurrency(rawCurrency)
  const amount = parseAmount(rawAmount)
  const parsedNote = typeof note === 'string' ? note : ''

  const orderRef = db.collection('salesOrders').doc(orderId)
  const costRef = orderRef.collection('costs').doc()

  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef)
    if (!orderSnap.exists) {
      throw new Error(`Order not found: ${orderId}`)
    }
    const order = orderSnap.data() as SalesOrder
    if (!REALIZED_ORDER_STATUSES.includes(order.status)) {
      throw new Error(
        `Order status is '${order.status}' — a cost can only be added to a confirmed, shipped, or paid order.`,
      )
    }

    let amountCAD: Cents
    if (currency === 'CAD') {
      amountCAD = cents(amount)
    } else {
      if (!(order.currency === 'USD' && order.fxRate != null)) {
        throw new Error('A USD cost can only be added to a USD order — there is no frozen rate to convert it at.')
      }
      amountCAD = cents(Math.round(amount * order.fxRate))
    }

    const cost: WithFieldValue<OrderCost> = {
      costId: costRef.id,
      orderId,
      type: costType,
      currency,
      amount: currency === 'CAD' ? cents(amount) : foreignCents(amount),
      amountCAD,
      note: parsedNote,
      addedAt: FieldValue.serverTimestamp(),
    }
    tx.set(costRef, cost)

    return { costId: costRef.id, amountCAD }
  })
}
