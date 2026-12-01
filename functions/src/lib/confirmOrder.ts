import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { calculateTax } from './calculateTax.js'
import { currentTaxRateBps } from './taxRate.js'
import { convertOrderLinesToCAD } from './convertOrderCurrency.js'
import { cents } from './types.js'
import type {
  Buyer,
  BulkStock,
  Cents,
  ForeignCents,
  OrderLine,
  Payment,
  PaymentMethod,
  PurchaseCurrency,
  SalesOrder,
  SalesOrderLineCosts,
  StockItem,
  StockMovement,
  TaxConfig,
} from './types.js'

const PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'card', 'eTransfer']

export interface ConfirmOrderInput {
  orderId: string
  /** Legacy single-method shape — a counter sale that only ever pays one way, or an on-account wholesale order (confirmed via OrderBuilder, left null). Mutually exclusive with `payments`. */
  paymentMethod?: unknown
  /** docs/SCHEMA.md §21 — one or more payments, summing exactly to the order's total. Mutually exclusive with `paymentMethod`. A cash entry's `amount` is what's actually applied to the sale — the amount tendered and change due are a client-side-only computation, never sent here. */
  payments?: unknown
  /** Required to confirm a USD order — "today's rate," re-read fresh at the moment of actual sale, exactly like tax. Must not be supplied for a CAD order. Frozen forever once this call commits. */
  fxRate?: unknown
}

function parsePaymentMethod(raw: unknown): PaymentMethod | null {
  if (raw == null) return null
  if (typeof raw !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(raw)) {
    throw new Error(`paymentMethod must be one of ${PAYMENT_METHODS.join(', ')}.`)
  }
  return raw as PaymentMethod
}

interface ParsedPayment {
  method: PaymentMethod
  amount: number
}

function parsePaymentsArray(raw: unknown): ParsedPayment[] | null {
  if (raw == null) return null
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('payments must be a non-empty array.')
  }
  return raw.map((entry, i) => {
    const { method, amount } = (entry ?? {}) as Record<string, unknown>
    if (typeof method !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(method)) {
      throw new Error(`payments[${i}].method must be one of ${PAYMENT_METHODS.join(', ')}.`)
    }
    if (!Number.isInteger(amount) || (amount as number) <= 0) {
      throw new Error(`payments[${i}].amount must be a positive integer (cents).`)
    }
    return { method: method as PaymentMethod, amount: amount as number }
  })
}

/**
 * Resolves this confirm's payments and the legacy single-method field they
 * derive, per docs/SCHEMA.md §21. `payments` and `paymentMethod` on the
 * wire are mutually exclusive — exactly one path is taken:
 *
 * - `payments` given: validated and used directly; Σamount must equal
 *   `total` exactly or the confirm is rejected. `paymentMethod` is set
 *   when every payment shares one method (so an old reader that only
 *   knows that field keeps working for the common single-method case),
 *   and null when the sale actually split across methods — there's no
 *   single value that would be honest there.
 * - `payments` omitted: the legacy shape. A given `paymentMethod` becomes
 *   one payment for the full total; omitted/null stays an on-account
 *   order with no payments at all.
 */
function resolvePayments(
  rawPayments: unknown,
  rawPaymentMethod: unknown,
  total: Cents,
): { payments: Payment[]; paymentMethod: PaymentMethod | null } {
  const parsedPayments = parsePaymentsArray(rawPayments)
  if (parsedPayments) {
    if (rawPaymentMethod != null) {
      throw new Error('Pass either payments or paymentMethod, not both.')
    }
    const sum = parsedPayments.reduce((s, p) => s + p.amount, 0)
    if (sum !== total) {
      throw new Error(`Payments sum to ${sum} cents, expected the order total of ${total} cents.`)
    }
    const methods = new Set(parsedPayments.map((p) => p.method))
    return {
      payments: parsedPayments.map((p) => ({ method: p.method, amount: cents(p.amount) })),
      paymentMethod: methods.size === 1 ? parsedPayments[0].method : null,
    }
  }

  const paymentMethod = parsePaymentMethod(rawPaymentMethod)
  return {
    payments: paymentMethod ? [{ method: paymentMethod, amount: total }] : [],
    paymentMethod,
  }
}

function parseConfirmFxRate(raw: unknown, currency: PurchaseCurrency): number | null {
  if (currency === 'CAD') {
    if (raw != null) {
      throw new Error('fxRate must not be supplied to confirm a CAD order.')
    }
    return null
  }
  if (!(typeof raw === 'number' && raw > 0)) {
    throw new Error('fxRate must be a positive number to confirm a USD order.')
  }
  return raw
}

/**
 * Confirms a quoted order atomically. For each line:
 * - a serialized line (itemId set) flips its stockItem to sold and writes a
 *   'sale' movement, as before.
 * - a bulk line (itemId omitted) re-reads bulkStock fresh in this same
 *   transaction, re-validates qty is still available (createOrder's check
 *   was only a point-in-time estimate — a second sale may have confirmed
 *   first), decrements qtyOnHand, and writes a 'sale' movement — the qty
 *   decrement and the ledger row land in the same transaction, so
 *   bulkStock never drifts from what stockMovements says happened.
 *
 * unitCost for a bulk line's movement is the value already snapshotted
 * onto the order at quote time (from bulkStock.avgLandedCost then), not
 * re-read here — same as a serialized line's unitCost, which was always a
 * quote-time snapshot of that item's allocatedCost. This keeps the order's
 * own stored unitCost and the movement's unitCost identical by
 * construction, at the cost of the recorded cost being "as of quote time"
 * rather than "as of this instant" if a receiving landed in between.
 *
 * If any assertion fails, everything queued above is discarded — nothing
 * commits.
 */
export interface ConfirmOrderResult {
  orderId: string
  status: 'confirmed'
  subtotal: SalesOrder['subtotal']
  tax: SalesOrder['tax']
  taxRateBps: SalesOrder['taxRateBps']
  total: SalesOrder['total']
  payments: Payment[]
  paymentMethod: PaymentMethod | null
  currency: PurchaseCurrency
  fxRate: number | null
  subtotalOriginal: ForeignCents | null
}

export async function confirmOrder(
  db: Firestore,
  { orderId, paymentMethod, payments, fxRate }: ConfirmOrderInput,
): Promise<ConfirmOrderResult> {
  if (!orderId) {
    throw new Error('orderId is required.')
  }

  return db.runTransaction(async (tx) => {
    const orderRef = db.collection('salesOrders').doc(orderId)
    const orderSnap = await tx.get(orderRef)
    if (!orderSnap.exists) {
      throw new Error(`Order not found: ${orderId}`)
    }
    const order = orderSnap.data() as SalesOrder
    if (order.status !== 'quoted') {
      throw new Error(`Order status is '${order.status}', expected 'quoted'.`)
    }

    // docs/SCHEMA.md §22 — unitCost lives here, not on order.lines[] itself;
    // a parallel array, same index/order as order.lines, written by
    // createOrder and never reordered since.
    const lineCostsRef = db.collection('salesOrderLineCosts').doc(orderId)
    const lineCostsSnap = await tx.get(lineCostsRef)
    if (!lineCostsSnap.exists) {
      throw new Error(`salesOrderLineCosts not found: ${orderId}`)
    }
    const lineCosts = (lineCostsSnap.data() as SalesOrderLineCosts).lineCosts

    const currency: PurchaseCurrency = order.currency ?? 'CAD'
    const confirmFxRate = parseConfirmFxRate(fxRate, currency)

    // For a USD order, the CAD figures are recomputed fresh here from the
    // frozen USD line amounts and the rate given to this call — "today's
    // rate" — and never touched again after this commits, exactly like tax
    // below. A CAD order's lines/subtotal are untouched.
    let lines: OrderLine[] = order.lines
    let subtotal = order.subtotal
    let subtotalOriginal: ForeignCents | null = order.subtotalOriginal ?? null
    let appliedFxRate: number | null = null

    if (currency === 'USD') {
      const lineAmountsOriginal = order.lines.map((line) => line.unitPriceOriginal as ForeignCents)
      const conversion = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: confirmFxRate as number })
      lines = order.lines.map((line, i) => ({ ...line, unitPrice: conversion.lineAmountsCAD[i] }))
      subtotal = conversion.subtotalCAD
      subtotalOriginal = conversion.subtotalOriginal
      appliedFxRate = confirmFxRate

      // docs/SCHEMA.md §20's two invariants, asserted at the one moment a
      // USD order's CAD figures are frozen forever: Σ line CAD prices ==
      // CAD subtotal, and CAD subtotal == round(USD subtotal × rate).
      const lineSum = cents(lines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0))
      if (lineSum !== subtotal) {
        throw new Error(`Line CAD prices sum to ${lineSum}, expected subtotal ${subtotal}.`)
      }
      const expectedSubtotalCAD = Math.round(subtotalOriginal * (confirmFxRate as number))
      if (subtotal !== expectedSubtotalCAD) {
        throw new Error(
          `CAD subtotal ${subtotal} does not match round(USD subtotal × rate) = ${expectedSubtotalCAD}.`,
        )
      }
    }

    // Tax is calculated here, at confirm — not carried over from the quote
    // — and re-reads both the buyer's taxStatus and the rate config fresh,
    // since either could have changed while this quote sat around. Once
    // written below, it's never recomputed again: a past order's tax must
    // never move (docs/SCHEMA.md §3), even if the buyer's status or the
    // configured rate changes afterward. Always computed on the CAD
    // subtotal above — a USD order's tax is never stored separately in
    // USD, so nothing changes in how the HST report reads this field.
    const buyerRef = db.collection('buyers').doc(order.buyerId)
    const taxConfigRef = db.collection('config').doc('tax')
    const [buyerSnap, taxConfigSnap] = await Promise.all([tx.get(buyerRef), tx.get(taxConfigRef)])
    if (!buyerSnap.exists) {
      throw new Error(`Buyer not found: ${order.buyerId}`)
    }
    if (!taxConfigSnap.exists) {
      throw new Error('config/tax is not set up.')
    }
    const buyer = buyerSnap.data() as Buyer
    const taxConfig = taxConfigSnap.data() as TaxConfig
    const rateBps = currentTaxRateBps(
      taxConfig.rates.map((r) => ({ effectiveFrom: r.effectiveFrom.toDate(), rateBps: r.rateBps })),
      new Date(),
    )
    const taxStatus = buyer.taxStatus ?? 'taxable'
    // Frozen here for the same reason as taxStatus (docs/SCHEMA.md §23):
    // correcting a buyer's country later must never move a past sale
    // between the local and export columns of a report.
    const buyerCountry = buyer.country || 'CA'
    const { tax, appliedRateBps } = calculateTax({ subtotal, taxStatus, rateBps })
    const total = cents(subtotal + tax)

    const { payments: resolvedPayments, paymentMethod: resolvedPaymentMethod } = resolvePayments(
      payments,
      paymentMethod,
      total,
    )

    // Indexes carried alongside each filtered line so lineCosts[i] (a
    // parallel array over the *full*, unfiltered `lines`) can still be
    // looked up correctly after filtering by kind.
    const itemLineEntries = lines.map((line, i) => ({ line, i })).filter(({ line }) => line.itemId != null)
    const bulkLineEntries = lines.map((line, i) => ({ line, i })).filter(({ line }) => line.itemId == null)
    const itemLines = itemLineEntries.map(({ line }) => line)
    const bulkLines = bulkLineEntries.map(({ line }) => line)

    const itemRefs = itemLines.map((line) => db.collection('stockItems').doc(line.itemId as string))
    const itemSnaps = await Promise.all(itemRefs.map((ref) => tx.get(ref)))
    itemSnaps.forEach((snap, i) => {
      const line = itemLines[i]
      if (!snap.exists) {
        throw new Error(`stockItem not found: ${line.itemId}`)
      }
      const item = snap.data() as StockItem
      if (item.status !== 'reserved') {
        throw new Error(`stockItem ${line.itemId} is '${item.status}', expected 'reserved'.`)
      }
    })

    // Grouped by skuCode, not one ref per line: a sale-discount split
    // (applyDiscounts.ts, docs/SCHEMA.md §21) can give one bulk SKU two
    // order lines. Reading/decrementing per line would read the same
    // bulkStock doc twice in this same transaction (both calls seeing the
    // same pre-decrement qtyOnHand) and then write it twice — last write
    // wins, silently undercounting the decrement by every line but the
    // last. Summing first and writing once per SKU decrements by the full
    // combined qty regardless of how many lines it's split across.
    const bulkQtyBySkuCode = new Map<string, number>()
    for (const line of bulkLines) {
      bulkQtyBySkuCode.set(line.skuCode, (bulkQtyBySkuCode.get(line.skuCode) ?? 0) + line.qty)
    }
    const bulkSkuCodes = [...bulkQtyBySkuCode.keys()]
    const bulkStockRefs = bulkSkuCodes.map((skuCode) => db.collection('bulkStock').doc(skuCode))
    const bulkStockSnaps = await Promise.all(bulkStockRefs.map((ref) => tx.get(ref)))
    const newQtyOnHand = bulkStockSnaps.map((snap, i) => {
      const skuCode = bulkSkuCodes[i]
      const totalQty = bulkQtyBySkuCode.get(skuCode)!
      if (!snap.exists) {
        throw new Error(`bulkStock not found: ${skuCode}`)
      }
      const stock = snap.data() as BulkStock
      const remaining = stock.qtyOnHand - totalQty
      if (remaining < 0) {
        throw new Error(`Not enough stock for ${skuCode}: have ${stock.qtyOnHand}, need ${totalQty}.`)
      }
      return remaining
    })

    itemLines.forEach((line, i) => {
      const itemUpdate: WithFieldValue<Pick<StockItem, 'status' | 'soldPrice' | 'soldDate' | 'buyerId'>> = {
        status: 'sold',
        soldPrice: line.unitPrice,
        soldDate: FieldValue.serverTimestamp(),
        buyerId: order.buyerId,
      }
      tx.update(itemRefs[i], itemUpdate)

      const movementRef = db.collection('stockMovements').doc()
      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRef.id,
        at: FieldValue.serverTimestamp(),
        type: 'sale',
        skuCode: line.skuCode,
        itemId: line.itemId as string,
        qty: -1,
        unitCost: lineCosts[itemLineEntries[i].i],
        ref: orderId,
        brand: 'mobisource',
        note: '',
      }
      tx.set(movementRef, movement)
    })

    // One bulkStock write per unique SKU (grouped above), but still one
    // 'sale' ledger row per order line — a split line's two rows, same
    // skuCode, together still account for the exact qty decremented above.
    bulkStockRefs.forEach((ref, i) => {
      tx.update(ref, { qtyOnHand: newQtyOnHand[i] })
    })

    bulkLines.forEach((line, i) => {
      const movementRef = db.collection('stockMovements').doc()
      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRef.id,
        at: FieldValue.serverTimestamp(),
        type: 'sale',
        skuCode: line.skuCode,
        itemId: '',
        qty: -line.qty,
        unitCost: lineCosts[bulkLineEntries[i].i],
        ref: orderId,
        brand: 'mobisource',
        note: '',
      }
      tx.set(movementRef, movement)
    })

    tx.update(orderRef, {
      status: 'confirmed',
      paymentMethod: resolvedPaymentMethod,
      payments: resolvedPayments,
      lines,
      subtotal,
      tax,
      taxRateBps: appliedRateBps,
      taxStatus,
      buyerCountry,
      total,
      confirmedAt: FieldValue.serverTimestamp(),
      fxRate: appliedFxRate,
      subtotalOriginal,
    })

    return {
      orderId,
      status: 'confirmed' as const,
      subtotal,
      tax,
      taxRateBps: appliedRateBps,
      total,
      payments: resolvedPayments,
      paymentMethod: resolvedPaymentMethod,
      currency,
      fxRate: appliedFxRate,
      subtotalOriginal,
    }
  })
}
