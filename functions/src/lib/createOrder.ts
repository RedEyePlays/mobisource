import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { resolveLinePrice } from './resolveLinePrice.js'
import { calculateTax } from './calculateTax.js'
import { currentTaxRateBps } from './taxRate.js'
import { convertOrderLinesToCAD } from './convertOrderCurrency.js'
import { applyDiscounts } from './applyDiscounts.js'
import type { DiscountLine, LineOverrideInstruction, SaleDiscountInstruction } from './applyDiscounts.js'
import { cents, foreignCents } from './types.js'
import type {
  BulkStock,
  Buyer,
  ForeignCents,
  OrderDiscounts,
  OrderLine,
  OrderLineDiscount,
  PurchaseCurrency,
  SalesOrder,
  Sku,
  StockItem,
  TaxConfig,
} from './types.js'

// ---------------------------------------------------------------------------
// Raw, untrusted shapes as they arrive from the client — unknown until
// validated below, matching teardownDonor's `parts: unknown` / receiving's
// `lines: unknown` convention (a wire value is never actually branded).
// ---------------------------------------------------------------------------

export interface CreateOrderInput {
  buyerId: string
  /** Serialized lines: one specific stockItem each, qty always 1. */
  itemIds?: unknown
  /** Bulk lines: a SKU + qty against bulkStock, no specific item. Rejected when currency is 'USD'. */
  bulkLines?: unknown
  /** 'CAD' | 'USD'. Defaults to 'CAD'. */
  currency?: unknown
  /** Required (positive) when currency is 'USD'; must not be supplied for 'CAD'. Re-read and frozen fresh at confirm — this is only a preview. */
  fxRate?: unknown
  /** Required when currency is 'USD': one USD-cents price per entry in itemIds, same order, same length. An overseas deal is individually negotiated, not off the standard price list, so this replaces resolveLinePrice for USD lines. */
  unitPricesOriginal?: unknown
  /** docs/SCHEMA.md §21 — per-line price overrides. Each entry identifies its line by itemId (serialized) or skuCode (bulk — bulkLines reject duplicate codes, so skuCode alone is unambiguous). Every entry needs a reason. */
  lineOverrides?: unknown
  /** docs/SCHEMA.md §21 — a whole-sale discount (amount or percent), spread across lines proportional to their own total. Needs a reason. */
  saleDiscount?: unknown
  /** The staff uid applying a discount — supplied by the onCall wrapper from the authenticated request, never trusted from the client directly. Required when lineOverrides or saleDiscount is given. */
  appliedBy?: unknown
}

export interface CreateOrderResult {
  orderId: string
  subtotal: SalesOrder['subtotal']
  tax: SalesOrder['tax']
  taxRateBps: SalesOrder['taxRateBps']
  total: SalesOrder['total']
  lines: OrderLine[]
  discounts: OrderDiscounts | null
  currency: PurchaseCurrency
  fxRate: number | null
  subtotalOriginal: ForeignCents | null
}

interface ParsedBulkLine {
  skuCode: string
  qty: number
}

function parseBulkLines(raw: unknown): ParsedBulkLine[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) {
    throw new Error('bulkLines must be an array.')
  }
  const seen = new Set<string>()
  return raw.map((entry, i) => {
    const { skuCode, qty } = (entry ?? {}) as { skuCode?: unknown; qty?: unknown }
    if (typeof skuCode !== 'string' || !skuCode) {
      throw new Error(`bulkLines[${i}].skuCode is required.`)
    }
    if (seen.has(skuCode)) {
      throw new Error(`Duplicate skuCode in bulkLines: ${skuCode}`)
    }
    seen.add(skuCode)
    if (!Number.isInteger(qty) || (qty as number) <= 0) {
      throw new Error(`bulkLines[${i}].qty for ${skuCode} must be a positive integer.`)
    }
    return { skuCode, qty: qty as number }
  })
}

function parseItemIds(raw: unknown): string[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) {
    throw new Error('itemIds must be an array.')
  }
  const ids = raw as string[]
  if (new Set(ids).size !== ids.length) {
    throw new Error('itemIds must not contain duplicates.')
  }
  return ids
}

function parseCurrency(raw: unknown): PurchaseCurrency {
  if (raw == null) return 'CAD'
  if (raw !== 'CAD' && raw !== 'USD') {
    throw new Error("currency must be 'CAD' or 'USD'.")
  }
  return raw
}

function parseFxRate(raw: unknown, currency: PurchaseCurrency): number | null {
  if (currency === 'CAD') {
    if (raw != null) {
      throw new Error('fxRate must not be supplied for a CAD order.')
    }
    return null
  }
  if (!(typeof raw === 'number' && raw > 0)) {
    throw new Error('fxRate must be a positive number for a USD order.')
  }
  return raw
}

function parseUnitPricesOriginal(raw: unknown, itemIds: string[]): ForeignCents[] {
  if (!Array.isArray(raw) || raw.length !== itemIds.length) {
    throw new Error('unitPricesOriginal must be an array with one entry per itemId, in the same order.')
  }
  return raw.map((price, i) => {
    if (!Number.isInteger(price) || (price as number) < 0) {
      throw new Error(`unitPricesOriginal[${i}] must be a non-negative integer (cents).`)
    }
    return foreignCents(price as number)
  })
}

interface ParsedLineOverrideRequest {
  itemId?: string
  skuCode?: string
  unitPrice: number
  reason: string
}

function parseLineOverrideRequests(raw: unknown): ParsedLineOverrideRequest[] {
  if (raw == null) return []
  if (!Array.isArray(raw)) {
    throw new Error('lineOverrides must be an array.')
  }
  return raw.map((entry, i) => {
    const { itemId, skuCode, unitPrice, reason } = (entry ?? {}) as Record<string, unknown>
    if (itemId == null && (typeof skuCode !== 'string' || !skuCode)) {
      throw new Error(`lineOverrides[${i}] must identify a line by itemId or skuCode.`)
    }
    if (itemId != null && typeof itemId !== 'string') {
      throw new Error(`lineOverrides[${i}].itemId must be a string.`)
    }
    if (!Number.isInteger(unitPrice) || (unitPrice as number) < 0) {
      throw new Error(`lineOverrides[${i}].unitPrice must be a non-negative integer (cents).`)
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new Error(`lineOverrides[${i}] needs a reason.`)
    }
    return {
      itemId: itemId as string | undefined,
      skuCode: skuCode as string | undefined,
      unitPrice: unitPrice as number,
      reason: reason.trim(),
    }
  })
}

interface ParsedSaleDiscountRequest {
  type: 'amount' | 'percent'
  value: number
  reason: string
}

function parseSaleDiscountRequest(raw: unknown): ParsedSaleDiscountRequest | null {
  if (raw == null) return null
  const { type, value, reason } = (raw ?? {}) as Record<string, unknown>
  if (type !== 'amount' && type !== 'percent') {
    throw new Error("saleDiscount.type must be 'amount' or 'percent'.")
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('saleDiscount.value must be a number.')
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new Error('saleDiscount needs a reason.')
  }
  return { type, value, reason: reason.trim() }
}

/**
 * Quotes an order: resolves pricing server-side (the client never supplies
 * or sees a price) and, for serialized lines, reserves each stockItem so a
 * second, concurrent quote can't also claim it. Nothing is sold and no
 * stock is decremented yet — see confirmOrder.ts.
 *
 * A bulk line (docs/SCHEMA.md §3 salesOrders) only validates qty against
 * bulkStock.qtyOnHand here as a point-in-time, best-effort check — there's
 * no per-unit reservation for pooled stock the way there is for a specific
 * stockItem, so this can still be oversold by a second concurrent sale
 * between quote and confirm. confirmOrder re-validates and actually
 * decrements bulkStock, atomically with the ledger row, which is the only
 * place that check is authoritative.
 */
export async function createOrder(
  db: Firestore,
  {
    buyerId,
    itemIds,
    bulkLines,
    currency: rawCurrency,
    fxRate: rawFxRate,
    unitPricesOriginal: rawUnitPricesOriginal,
    lineOverrides: rawLineOverrides,
    saleDiscount: rawSaleDiscount,
    appliedBy,
  }: CreateOrderInput,
): Promise<CreateOrderResult> {
  if (!buyerId) {
    throw new Error('buyerId is required.')
  }
  const currency = parseCurrency(rawCurrency)
  const fxRate = parseFxRate(rawFxRate, currency)
  const ids = parseItemIds(itemIds)
  const bulk = parseBulkLines(bulkLines)
  if (currency === 'USD' && bulk.length > 0) {
    throw new Error('A USD order only supports serialized item lines, not bulkLines.')
  }
  if (ids.length === 0 && bulk.length === 0) {
    throw new Error('itemIds or bulkLines must include at least one line.')
  }
  const unitPricesOriginal = currency === 'USD' ? parseUnitPricesOriginal(rawUnitPricesOriginal, ids) : null
  const lineOverrideRequests = parseLineOverrideRequests(rawLineOverrides)
  const saleDiscountRequest = parseSaleDiscountRequest(rawSaleDiscount)
  if ((lineOverrideRequests.length > 0 || saleDiscountRequest) && (typeof appliedBy !== 'string' || !appliedBy)) {
    throw new Error('appliedBy is required when a discount is given.')
  }

  const orderRef = db.collection('salesOrders').doc()

  return db.runTransaction(async (tx) => {
    const buyerRef = db.collection('buyers').doc(buyerId)
    const taxConfigRef = db.collection('config').doc('tax')
    const [buyerSnap, taxConfigSnap] = await Promise.all([tx.get(buyerRef), tx.get(taxConfigRef)])
    if (!buyerSnap.exists) {
      throw new Error(`Buyer not found: ${buyerId}`)
    }
    const buyer = buyerSnap.data() as Buyer

    const itemRefs = ids.map((id) => db.collection('stockItems').doc(id))
    const itemSnaps = await Promise.all(itemRefs.map((ref) => tx.get(ref)))

    const items = itemSnaps.map((snap, i) => {
      if (!snap.exists) {
        throw new Error(`stockItem not found: ${ids[i]}`)
      }
      const item = snap.data() as StockItem
      if (item.status !== 'inStock') {
        throw new Error(`stockItem ${ids[i]} is '${item.status}', expected 'inStock'.`)
      }
      return { ref: itemRefs[i], id: ids[i], ...item }
    })

    const itemSkuRefs = items.map((item) => db.collection('skus').doc(item.skuCode))
    const itemSkuSnaps = await Promise.all(itemSkuRefs.map((ref) => tx.get(ref)))

    const itemLines: OrderLine[] = items.map((item, i) => {
      if (!itemSkuSnaps[i].exists) {
        throw new Error(`SKU not found: ${item.skuCode}`)
      }
      if (currency === 'USD') {
        return {
          skuCode: item.skuCode,
          itemId: item.id,
          qty: 1,
          // Placeholders — replaced below once converted; never read before then.
          listUnitPrice: cents(0),
          unitPrice: cents(0),
          unitCost: item.allocatedCost,
          unitPriceOriginal: unitPricesOriginal![i],
        }
      }
      const sku = itemSkuSnaps[i].data() as Sku
      const unitPrice = resolveLinePrice({ sku, buyer, qty: 1 })
      return {
        skuCode: item.skuCode,
        itemId: item.id,
        qty: 1,
        listUnitPrice: unitPrice,
        unitPrice,
        unitCost: item.allocatedCost,
      }
    })

    // USD lines: the USD subtotal is converted to CAD once, then spread back
    // across lines in proportion to their USD amounts — never each line
    // converted separately (docs/SCHEMA.md §20).
    let subtotalOriginal: ForeignCents | null = null
    if (currency === 'USD') {
      const conversion = convertOrderLinesToCAD({
        lineAmountsOriginal: itemLines.map((line) => line.unitPriceOriginal as ForeignCents),
        fxRate: fxRate as number,
      })
      itemLines.forEach((line, i) => {
        line.unitPrice = conversion.lineAmountsCAD[i]
        line.listUnitPrice = conversion.lineAmountsCAD[i]
      })
      subtotalOriginal = conversion.subtotalOriginal
    }

    const bulkSkuRefs = bulk.map((line) => db.collection('skus').doc(line.skuCode))
    const bulkSkuSnaps = await Promise.all(bulkSkuRefs.map((ref) => tx.get(ref)))
    const bulkStockRefs = bulk.map((line) => db.collection('bulkStock').doc(line.skuCode))
    const bulkStockSnaps = await Promise.all(bulkStockRefs.map((ref) => tx.get(ref)))

    const bulkLinesOut: OrderLine[] = bulk.map((line, i) => {
      if (!bulkSkuSnaps[i].exists) {
        throw new Error(`SKU not found: ${line.skuCode}`)
      }
      const sku = bulkSkuSnaps[i].data() as Sku
      const stock = bulkStockSnaps[i].exists ? (bulkStockSnaps[i].data() as BulkStock) : null
      const qtyOnHand = stock?.qtyOnHand ?? 0
      if (qtyOnHand < line.qty) {
        throw new Error(`Not enough stock for ${line.skuCode}: have ${qtyOnHand}, need ${line.qty}.`)
      }
      const unitPrice = resolveLinePrice({ sku, buyer, qty: line.qty })
      return {
        skuCode: line.skuCode,
        qty: line.qty,
        listUnitPrice: unitPrice,
        unitPrice,
        unitCost: stock!.avgLandedCost,
      }
    })

    const lines = [...itemLines, ...bulkLinesOut]

    // docs/SCHEMA.md §21 — discount instructions, never a client-supplied
    // price: every line above was just resolved server-side (or converted
    // from a frozen USD amount), and that's the only input a discount is
    // ever applied on top of. `finalLines` is what actually gets written —
    // it may hold more entries than `lines` did, since a sale discount that
    // doesn't divide evenly across a bulk line's units splits that one line
    // into two (applyDiscounts) rather than rejecting the whole sale; `lines`
    // itself is kept as the pre-split, one-per-requested-line array that the
    // override audit trail below still indexes into.
    let finalLines: OrderLine[] = lines
    let orderDiscounts: OrderDiscounts | undefined
    if (lineOverrideRequests.length > 0 || saleDiscountRequest) {
      const overrideInstructions: LineOverrideInstruction[] = lineOverrideRequests.map((req) => {
        const index = lines.findIndex((line) =>
          req.itemId != null ? line.itemId === req.itemId : line.skuCode === req.skuCode,
        )
        if (index === -1) {
          throw new Error(`lineOverrides: no matching line for ${req.itemId ?? req.skuCode}.`)
        }
        return { index, unitPrice: req.unitPrice }
      })
      const saleDiscountInstruction: SaleDiscountInstruction | null = saleDiscountRequest
        ? { type: saleDiscountRequest.type, value: saleDiscountRequest.value }
        : null

      const discountLines: DiscountLine[] = lines.map((line) => ({
        listUnitPrice: line.listUnitPrice,
        unitCost: line.unitCost,
        qty: line.qty,
      }))
      const result = applyDiscounts(discountLines, overrideInstructions, saleDiscountInstruction)

      // result.lineOverrides is produced by applying overrideInstructions in
      // the same order it was given, which is the same order as
      // lineOverrideRequests — so they zip by position, not by searching.
      const lineOverrides: OrderLineDiscount[] = result.lineOverrides.map((applied, i) => {
        const line = lines[applied.index]
        return {
          ...(line.itemId != null ? { itemId: line.itemId } : {}),
          skuCode: line.skuCode,
          listUnitPrice: applied.listUnitPrice,
          overriddenUnitPrice: applied.overriddenUnitPrice,
          reason: lineOverrideRequests[i].reason,
          belowCost: applied.belowCost,
          appliedBy: appliedBy as string,
        }
      })

      orderDiscounts = {
        lineOverrides,
        sale: result.saleDiscount
          ? {
              type: result.saleDiscount.type,
              value: result.saleDiscount.value,
              amountCents: result.saleDiscount.amountCents,
              reason: saleDiscountRequest!.reason,
              appliedBy: appliedBy as string,
            }
          : null,
      }

      // Rebuild the actual order lines from applyDiscounts' result — each
      // entry's sourceIndex points back into `lines` (pre-split) for every
      // field a discount never touches (skuCode, itemId, unitCost,
      // listUnitPrice); only unitPrice/qty come from the split itself.
      finalLines = result.lines.map((applied) => ({
        ...lines[applied.sourceIndex],
        unitPrice: applied.unitPrice,
        qty: applied.qty,
      }))
    }

    const subtotal = cents(finalLines.reduce((sum, line) => sum + line.unitPrice * line.qty, 0))

    // A preview only — confirmOrder recomputes and freezes the real tax at
    // confirm time, re-reading both the buyer's taxStatus and this config
    // fresh, since either may have changed by then. Shown here so a quote
    // under review (OrderBuilder) doesn't display a misleading $0 tax.
    if (!taxConfigSnap.exists) {
      throw new Error('config/tax is not set up.')
    }
    const taxConfig = taxConfigSnap.data() as TaxConfig
    const rateBps = currentTaxRateBps(
      taxConfig.rates.map((r) => ({ effectiveFrom: r.effectiveFrom.toDate(), rateBps: r.rateBps })),
      new Date(),
    )
    const { tax, appliedRateBps } = calculateTax({ subtotal, taxStatus: buyer.taxStatus ?? 'taxable', rateBps })
    const total = cents(subtotal + tax)

    const order: WithFieldValue<SalesOrder> = {
      orderId: orderRef.id,
      buyerId,
      lines: finalLines,
      subtotal,
      tax,
      taxRateBps: appliedRateBps,
      taxStatus: buyer.taxStatus ?? 'taxable',
      total,
      status: 'quoted',
      createdAt: FieldValue.serverTimestamp(),
      confirmedAt: null,
      paymentMethod: null,
      payments: [],
      ...(orderDiscounts ? { discounts: orderDiscounts } : {}),
      currency,
      fxRate,
      subtotalOriginal,
    }
    tx.set(orderRef, order)

    for (const item of items) {
      tx.update(item.ref, { status: 'reserved' })
    }

    return {
      orderId: orderRef.id,
      subtotal,
      tax,
      taxRateBps: appliedRateBps,
      total,
      lines: finalLines,
      discounts: orderDiscounts ?? null,
      currency,
      fxRate,
      subtotalOriginal,
    }
  })
}
