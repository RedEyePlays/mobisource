import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { allocateShipping } from './allocateShipping.js'
import { blendAvgLandedCost } from './blendAvgLandedCost.js'
import { receiptAmountToCAD, receiptNeedsFxRate } from './receiptCurrency.js'
import { supplierSkuMapLookupIds } from './supplierSkuMapId.js'
import { cents, foreignCents } from './types.js'
import type {
  BulkReceipt,
  BulkReceiptLine,
  BulkStock,
  BulkStockCosts,
  Cents,
  ForeignCents,
  PurchaseCurrency,
  Sku,
  StockMovement,
  Supplier,
  SupplierSkuMap,
} from './types.js'

const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function isCurrency(value: unknown): value is PurchaseCurrency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value)
}

// ---------------------------------------------------------------------------
// Raw, untrusted shapes as they arrive from the client. Every field is
// unknown until validated below — matching teardownDonor's `parts: unknown`
// approach, since a Cents-branded field at the wire boundary would be a
// fiction: nothing on the wire is actually branded.
// ---------------------------------------------------------------------------

export interface ReceiveShippingInput {
  currency?: unknown
  total?: unknown
}

export interface ReceiveOverrideInput {
  currency?: unknown
  amount?: unknown
}

export interface ReceiveLineInput {
  supplierSku?: unknown
  /** Optional: omit it to resolve from the supplier's part-number mapping (supplierId key first, then the legacy name key). */
  skuCode?: unknown
  qty?: unknown
  /** The unit cost in the receipt's `currency`, in that currency's cents. */
  unitCostOriginal?: unknown
  shippingOverride?: ReceiveOverrideInput | null
}

export interface ReceiveBulkShipmentInput {
  /** An active `suppliers/{supplierId}` (docs/SCHEMA.md §19). Its name is snapshotted onto the receipt. */
  supplierId?: unknown
  invoiceRef?: unknown
  /** The invoice currency — every line's unitCostOriginal is in it. */
  currency?: unknown
  /** USD→CAD. Required when anything on the receipt is in USD (a USD invoice, USD shipping or a USD override); ignored and stored as null otherwise. */
  fxRate?: unknown
  /** Null means shipping isn't known yet — post now, apply it later via applyReceiptShipping. */
  shipping?: ReceiveShippingInput | null
  lines?: unknown
  /** HST actually paid on this shipment, in CAD cents — an input tax credit (docs/SCHEMA.md §17). Optional; defaults to 0 (most overseas aftermarket imports have none). */
  hstPaidCAD?: unknown
}

// ---------------------------------------------------------------------------
// Parsed, trustworthy shapes used by the rest of this module.
// ---------------------------------------------------------------------------

interface ParsedOverride {
  currency: PurchaseCurrency
  amount: Cents
}

interface ParsedLine {
  supplierSku: string
  /** '' until resolved from supplierSkuMap inside the transaction. */
  skuCode: string
  qty: number
  unitCostOriginal: Cents | ForeignCents
  shippingOverride: ParsedOverride | null
}

interface ParsedShipping {
  currency: PurchaseCurrency
  total: Cents
}

interface ParsedInput {
  supplierId: string
  invoiceRef: string
  currency: PurchaseCurrency
  fxRate: number | null
  shipping: ParsedShipping | null
  lines: ParsedLine[]
  hstPaidCAD: Cents
}

function parseCurrencyAmount(raw: ReceiveShippingInput | ReceiveOverrideInput, amountField: string, label: string): ParsedOverride {
  if (!isCurrency(raw.currency)) {
    throw new Error(`${label} currency must be one of ${CURRENCIES.join(', ')}.`)
  }
  const amount = (raw as Record<string, unknown>)[amountField]
  if (!Number.isInteger(amount) || (amount as number) < 0) {
    throw new Error(`${label} ${amountField} must be a non-negative integer (cents).`)
  }
  return { currency: raw.currency, amount: cents(amount as number) }
}

function parseInput(input: ReceiveBulkShipmentInput): ParsedInput {
  if (typeof input.supplierId !== 'string' || !input.supplierId.trim()) {
    throw new Error('supplierId is required — pick the supplier from the Suppliers list.')
  }
  if (typeof input.invoiceRef !== 'string' || !input.invoiceRef.trim()) {
    throw new Error('invoiceRef is required.')
  }
  if (!isCurrency(input.currency)) {
    throw new Error(`currency must be one of ${CURRENCIES.join(', ')}.`)
  }
  const currency = input.currency
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error('lines must be a non-empty array.')
  }

  const lines: ParsedLine[] = (input.lines as ReceiveLineInput[]).map((line) => {
    if (typeof line.supplierSku !== 'string' || !line.supplierSku.trim()) {
      throw new Error(`supplierSku is required${typeof line.skuCode === 'string' && line.skuCode ? ` for ${line.skuCode}` : ''}.`)
    }
    if (line.skuCode != null && typeof line.skuCode !== 'string') {
      throw new Error(`skuCode for supplierSku ${line.supplierSku} must be a string.`)
    }
    const label = (line.skuCode as string | undefined) || line.supplierSku
    if (!Number.isInteger(line.qty) || (line.qty as number) <= 0) {
      throw new Error(`qty for ${label} must be a positive integer.`)
    }
    if (!Number.isInteger(line.unitCostOriginal) || (line.unitCostOriginal as number) < 0) {
      throw new Error(`unitCostOriginal for ${label} must be a non-negative integer (cents).`)
    }
    const raw = line.unitCostOriginal as number

    return {
      supplierSku: line.supplierSku,
      skuCode: (line.skuCode as string | undefined) ?? '',
      qty: line.qty as number,
      unitCostOriginal: currency === 'CAD' ? cents(raw) : foreignCents(raw),
      shippingOverride: line.shippingOverride
        ? parseCurrencyAmount(line.shippingOverride, 'amount', `shippingOverride for ${label}`)
        : null,
    }
  })

  const shipping = input.shipping ? parseCurrencyAmount(input.shipping, 'total', 'shipping') : null

  // A rate is needed only if something on this receipt is in USD; a CAD
  // invoice with CAD (or pending) shipping has no rate at all.
  const needsRate = receiptNeedsFxRate(currency, [
    shipping?.currency,
    ...lines.map((l) => l.shippingOverride?.currency),
  ])
  let fxRate: number | null = null
  if (needsRate) {
    if (!(typeof input.fxRate === 'number' && Number.isFinite(input.fxRate) && input.fxRate > 0)) {
      throw new Error(
        currency === 'USD'
          ? 'fxRate must be a positive number for a USD invoice.'
          : 'fxRate must be a positive number — this receipt has shipping in USD.',
      )
    }
    fxRate = input.fxRate
  }

  if (input.hstPaidCAD != null && (!Number.isInteger(input.hstPaidCAD) || (input.hstPaidCAD as number) < 0)) {
    throw new Error('hstPaidCAD must be a non-negative integer (cents).')
  }

  return {
    supplierId: input.supplierId,
    invoiceRef: input.invoiceRef,
    currency,
    fxRate,
    shipping: shipping ? { currency: shipping.currency, total: shipping.amount } : null,
    lines,
    hstPaidCAD: cents((input.hstPaidCAD as number) ?? 0),
  }
}

/**
 * Receives a bulk shipment per docs/SCHEMA.md §7, atomically. `db` is a
 * Firestore instance (admin SDK) so this is callable directly from tests
 * against the emulator, without going through the onCall wrapper.
 *
 * Shipping is optional: pass null when the freight bill hasn't arrived yet.
 * The receipt posts at unitCost only (no shipping component) with
 * shippingStatus 'pending', and applyReceiptShipping resolves it later.
 */
export async function receiveBulkShipment(
  db: Firestore,
  rawInput: ReceiveBulkShipmentInput,
): Promise<{ receiptId: string }> {
  const { supplierId, invoiceRef, currency, fxRate, shipping, lines, hstPaidCAD } = parseInput(rawInput)

  const receiptRef = db.collection('bulkReceipts').doc()

  return db.runTransaction(async (tx) => {
    // --- Reads (all before any write). ---
    const supplierSnap = await tx.get(db.collection('suppliers').doc(supplierId))
    if (!supplierSnap.exists) {
      throw new Error(`Supplier not found: ${supplierId}`)
    }
    const supplierDoc = supplierSnap.data() as Supplier
    if (!supplierDoc.active) {
      throw new Error(`${supplierDoc.name} is not an active supplier.`)
    }
    const supplier = supplierDoc.name

    // Supplier part numbers (docs/SCHEMA.md §7): look up the supplierId key
    // first, then the legacy key for this supplier's name. A line without a
    // skuCode resolves from whichever exists; every line's mapping is then
    // written under the supplierId key below, so a legacy-key hit is
    // re-keyed in this same transaction. Legacy docs are never deleted.
    const lookupIds = lines.map((line) => supplierSkuMapLookupIds(supplierId, supplier, line.supplierSku))
    const currentMapSnaps = await Promise.all(
      lookupIds.map((ids) => tx.get(db.collection('supplierSkuMap').doc(ids.current))),
    )
    const legacyMapSnaps = await Promise.all(
      lookupIds.map((ids) => (ids.legacy ? tx.get(db.collection('supplierSkuMap').doc(ids.legacy)) : null)),
    )
    lines.forEach((line, i) => {
      if (line.skuCode) return
      const hit = currentMapSnaps[i].exists ? currentMapSnaps[i] : legacyMapSnaps[i]?.exists ? legacyMapSnaps[i] : null
      if (!hit) {
        throw new Error(`No SKU is mapped to ${supplier} part number ${line.supplierSku} — pick one.`)
      }
      line.skuCode = (hit.data() as SupplierSkuMap).skuCode
    })

    const seenSkuCodes = new Set<string>()
    for (const line of lines) {
      if (seenSkuCodes.has(line.skuCode)) {
        throw new Error(`Duplicate skuCode in lines: ${line.skuCode}`)
      }
      seenSkuCodes.add(line.skuCode)
    }

    const skuRefs = lines.map((line) => db.collection('skus').doc(line.skuCode))
    const skuSnaps = await Promise.all(skuRefs.map((ref) => tx.get(ref)))
    const bulkStockRefs = lines.map((line) => db.collection('bulkStock').doc(line.skuCode))
    const bulkStockSnaps = await Promise.all(bulkStockRefs.map((ref) => tx.get(ref)))
    const bulkStockCostsRefs = lines.map((line) => db.collection('bulkStockCosts').doc(line.skuCode))
    const bulkStockCostsSnaps = await Promise.all(bulkStockCostsRefs.map((ref) => tx.get(ref)))

    skuSnaps.forEach((snap, i) => {
      if (!snap.exists) {
        throw new Error(`SKU not found: ${lines[i].skuCode}`)
      }
      const sku = snap.data() as Sku
      if (!sku.active) {
        throw new Error(`${lines[i].skuCode} is not an active SKU.`)
      }
      // A serialized SKU's stock is per-unit stockItems; bulk receiving
      // can only ever add to bulkStock.
      if (sku.trackingMode !== 'bulk') {
        throw new Error(`${lines[i].skuCode} is tracked per unit, not in bulk — it can't be received by the box.`)
      }
    })

    // Shipping allocation. Currency-normalize to CAD cents first (shipping
    // and its per-line overrides can each be billed in either currency),
    // then hand the currency-agnostic split to allocateShipping.
    let shippingTotalCAD: Cents | null = null
    let shippingAllocatedByCode = new Map<string, Cents>()
    if (shipping) {
      shippingTotalCAD = receiptAmountToCAD(shipping.total, shipping.currency, fxRate)
      const overrideCADByCode = new Map<string, Cents>()
      for (const line of lines) {
        if (line.shippingOverride) {
          overrideCADByCode.set(
            line.skuCode,
            receiptAmountToCAD(line.shippingOverride.amount, line.shippingOverride.currency, fxRate),
          )
        }
      }
      const allocations = allocateShipping(
        shippingTotalCAD,
        lines.map((line) => ({
          skuCode: line.skuCode,
          qty: line.qty,
          overrideCents: overrideCADByCode.get(line.skuCode) ?? null,
        })),
      )
      shippingAllocatedByCode = new Map(allocations.map((a) => [a.skuCode, a.shippingAllocatedCents]))
    }

    const receiptLines: BulkReceiptLine[] = []

    lines.forEach((line, i) => {
      const unitCostCAD = receiptAmountToCAD(line.unitCostOriginal, currency, fxRate)
      const shippingAllocatedCAD = shippingAllocatedByCode.get(line.skuCode) ?? cents(0)
      const landedCostCAD = cents(unitCostCAD + Math.round(shippingAllocatedCAD / line.qty))

      const overrideCurrency = line.shippingOverride?.currency ?? null
      const overrideAmount = line.shippingOverride?.amount ?? null
      const overrideAmountCAD = line.shippingOverride
        ? receiptAmountToCAD(line.shippingOverride.amount, line.shippingOverride.currency, fxRate)
        : null

      receiptLines.push({
        skuCode: line.skuCode,
        supplierSku: line.supplierSku,
        qty: line.qty,
        unitCostOriginal: line.unitCostOriginal,
        unitCostCAD,
        shippingOverrideCurrency: overrideCurrency,
        shippingOverrideAmount: overrideAmount,
        shippingOverrideAmountCAD: overrideAmountCAD,
        shippingAllocatedCAD,
        landedCostCAD,
        unitsCorrected: null,
        discrepancyCAD: null,
      })

      const mapRef = db.collection('supplierSkuMap').doc(lookupIds[i].current)
      const mapping: WithFieldValue<SupplierSkuMap> = {
        supplierId,
        supplier,
        supplierSku: line.supplierSku,
        skuCode: line.skuCode,
      }
      tx.set(mapRef, mapping)

      const existingBulkStock = bulkStockSnaps[i].exists ? (bulkStockSnaps[i].data() as BulkStock) : null
      const existingBulkStockCosts = bulkStockCostsSnaps[i].exists
        ? (bulkStockCostsSnaps[i].data() as BulkStockCosts)
        : null
      const newQtyOnHand = (existingBulkStock?.qtyOnHand ?? 0) + line.qty
      const newAvgLandedCost = blendAvgLandedCost(
        existingBulkStock && existingBulkStockCosts
          ? { qtyOnHand: existingBulkStock.qtyOnHand, avgLandedCost: existingBulkStockCosts.avgLandedCost }
          : null,
        line.qty,
        landedCostCAD,
      )
      const bulkStock: WithFieldValue<BulkStock> = {
        skuCode: line.skuCode,
        qtyOnHand: newQtyOnHand,
        lastReceivedAt: FieldValue.serverTimestamp(),
        reorderPoint: existingBulkStock?.reorderPoint ?? 0,
      }
      tx.set(bulkStockRefs[i], bulkStock)

      // docs/SCHEMA.md §22 — avgLandedCost lives here, same transaction,
      // never on the public bulkStock doc above.
      const bulkStockCosts: WithFieldValue<BulkStockCosts> = { avgLandedCost: newAvgLandedCost }
      tx.set(bulkStockCostsRefs[i], bulkStockCosts)

      const movementRef = db.collection('stockMovements').doc()
      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRef.id,
        at: FieldValue.serverTimestamp(),
        type: 'receive',
        skuCode: line.skuCode,
        itemId: '',
        qty: line.qty,
        unitCost: landedCostCAD,
        ref: receiptRef.id,
        brand: 'mobisource',
        note: '',
      }
      tx.set(movementRef, movement)
    })

    const receipt: WithFieldValue<BulkReceipt> = {
      receiptId: receiptRef.id,
      supplierId,
      supplier,
      invoiceRef,
      currency,
      fxRate,
      receivedAt: FieldValue.serverTimestamp(),
      shippingStatus: shipping ? 'included' : 'pending',
      shippingCurrency: shipping?.currency ?? null,
      shippingTotal: shipping?.total ?? null,
      shippingTotalCAD,
      shippingAppliedAt: null,
      totalDiscrepancyCAD: cents(0),
      hstPaidCAD,
      lines: receiptLines,
    }
    tx.set(receiptRef, receipt)

    return { receiptId: receiptRef.id }
  })
}
