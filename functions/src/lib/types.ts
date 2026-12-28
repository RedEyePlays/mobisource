import type { Timestamp } from 'firebase-admin/firestore'

// ---------------------------------------------------------------------------
// Money — docs/SCHEMA.md: "Store money as integer cents, not floats."
//
// Cents is branded so a plain `number` (e.g. a dollar amount, or a count)
// can never be passed where a money value is expected without an explicit,
// visible conversion. Arithmetic on two Cents values still produces a plain
// `number` (TS doesn't propagate brands through operators), so call `cents()`
// again on the result before storing or returning it.
// ---------------------------------------------------------------------------

declare const CentsBrand: unique symbol
export type Cents = number & { readonly [CentsBrand]: true }

/** Asserts a plain number is a Cents value. The one place a bare number becomes money. */
export function cents(value: number): Cents {
  return value as Cents
}

// ---------------------------------------------------------------------------
// ForeignCents — docs/SCHEMA.md §20. A USD order's entered amounts are
// cents too, but in a different currency than every other money field in
// this codebase (which all mean CAD). A separate brand — not just reusing
// Cents — makes passing a USD amount where a CAD one is expected a type
// error, not a bug report: the whole point of this field existing at all.
// Never compare a ForeignCents to a Cents directly; convert first.
// ---------------------------------------------------------------------------

declare const ForeignCentsBrand: unique symbol
export type ForeignCents = number & { readonly [ForeignCentsBrand]: true }

/** Asserts a plain number is a ForeignCents value (non-CAD currency cents). */
export function foreignCents(value: number): ForeignCents {
  return value as ForeignCents
}

// ---------------------------------------------------------------------------
// Enums — every closed set of string values named in docs/SCHEMA.md.
// ---------------------------------------------------------------------------

/** docs/SCHEMA.md §1 "Part codes" table. */
export type PartType =
  | 'SCRN'
  | 'LOGIC'
  | 'HOUSASM'
  | 'HOUS'
  | 'BGLS'
  | 'BATT'
  | 'CAMR'
  | 'CAMF'
  | 'CHRG'
  | 'NFC'
  | 'SPKR'
  | 'EARP'
  | 'PROX'
  | 'FLSH'
  | 'TAPT'

/**
 * docs/SCHEMA.md §1 — a part SKU's grade, which also says where it came
 * from: A/B/C are pulls (harvested from a phone), N/INC/OLED are
 * aftermarket (N = new aftermarket, no finer type; INC = incell; OLED =
 * soft OLED), OEM is genuine new. The pull and aftermarket sets are
 * disjoint, so a pull and an aftermarket part can never share a code.
 * Not donors.condition (§3) — different enum, same letters.
 */
export type Grade = 'A' | 'B' | 'C' | 'N' | 'INC' | 'OLED' | 'OEM'

/** The grades a part harvested from a phone can have — the only ones teardown ever outputs. */
export const PULL_GRADES: readonly Grade[] = ['A', 'B', 'C']

/** docs/SCHEMA.md §2. */
export type TrackingMode = 'serialized' | 'bulk'

/** docs/SCHEMA.md §3 `donors.condition` — donor grade, maps to TeardownProfileGrade. */
export type DonorCondition = 'A' | 'B' | 'C' | 'D'

/** docs/SCHEMA.md §3 `donors.source` — how the donor was acquired. Not skus.source. */
export type DonorSource = 'local' | 'china' | 'trade-in'

/** docs/SCHEMA.md §3 `donors.purchaseCurrency`. */
export type PurchaseCurrency = 'CAD' | 'USD'

/** docs/SCHEMA.md §3 `donors.status`. */
export type DonorStatus = 'intact' | 'tornDown' | 'resoldWhole'

/** docs/SCHEMA.md §3 `stockItems.status`. */
export type StockItemStatus = 'inStock' | 'reserved' | 'sold' | 'scrapped' | 'returned'

/** docs/SCHEMA.md §3 `stockMovements.type`. */
export type MovementType =
  | 'receive'
  | 'teardownIn'
  | 'teardownOut'
  | 'sale'
  | 'return'
  | 'scrap'
  | 'adjust'
  | 'transfer'
  | 'release'

/** docs/SCHEMA.md §3 `stockMovements.brand`. */
export type MovementBrand = 'mobisource' | 'flipthattech'

/** docs/SCHEMA.md §3 `buyers.type`. */
export type BuyerType = 'repairShop' | 'broker' | 'exporter' | 'retail'

/** docs/SCHEMA.md §3 `buyers.tier` — worst-to-best; see the pricing rule under `salesOrders`. */
export type BuyerTier = 'standard' | 'preferred' | 'partner'

/** docs/SCHEMA.md §3 `buyers.terms`. */
export type BuyerTerms = 'prepay' | 'net7' | 'net15'

/** docs/SCHEMA.md §3 `buyers.taxStatus` — default 'taxable'. exempt/zeroRated both charge 0 HST; kept as separate statuses since they mean different things on a real return, even though this codebase treats them identically today (see calculateTax.ts). */
export type BuyerTaxStatus = 'taxable' | 'exempt' | 'zeroRated'

/** docs/SCHEMA.md §3 `salesOrders.status` — 'cancelled' is terminal, from either an explicit cancelOrder or the 7-day auto-expiry sweep (§14). */
export type SalesOrderStatus = 'quoted' | 'confirmed' | 'shipped' | 'paid' | 'cancelled'

/** docs/SCHEMA.md §3 `salesOrders.paymentMethod` — captured at confirm time for a counter sale; null for an on-account wholesale order. */
export type PaymentMethod = 'cash' | 'card' | 'eTransfer'

/** docs/SCHEMA.md §3.5 `teardownProfiles.donorGrade` — a group of two DonorCondition values. */
export type TeardownProfileGrade = 'AB' | 'CD'

/** docs/SCHEMA.md §1 `skus.kind`. A doc written before this field existed has none; every reader treats that the same as 'part', no backfill. */
export type SkuKind = 'part' | 'accessory'

/** docs/SCHEMA.md §1 — the fixed, short accessory category list. Keep it that way, same reasoning as PartType. */
export type AccessoryCategory = 'CABL' | 'ADPT' | 'CASE' | 'PROT' | 'BATT' | 'OTHR'

// ---------------------------------------------------------------------------
// Firestore document interfaces — one per collection in docs/SCHEMA.md §3/§3.5.
// ---------------------------------------------------------------------------

/**
 * `skus/{skuCode}` — docs/SCHEMA.md §1. A part and an accessory are two
 * kinds of SKU in the same collection, not a union type: every reader
 * that only cares about one kind branches on `kind` and reads the fields
 * that kind actually set, rather than this interface enforcing it.
 *
 * Part-only: partType, model, grade, source, expectedResale.
 * Accessory-only: brand, displayName, category, variant, barcode.
 */
export interface Sku {
  skuCode: string
  /** 'part' | 'accessory'. A doc written before this field existed has none; every reader treats that the same as 'part', no backfill. */
  kind: SkuKind
  /** `skus.skuNumber` — a short sequential number (10001, 10002, ...) people can type/say/read off a shelf instead of the descriptive skuCode. Assigned once, in the same transaction as createSku (or by the one-time assignSkuNumbers backfill for a SKU that predates this field); never reused or changed. The skuCode doc ID stays the real key everywhere else — this is an alias for finding a SKU, never a key anything else stores. */
  skuNumber: number
  /** docs/SCHEMA.md §1 — part only. */
  partType?: PartType
  /** docs/SCHEMA.md §1 — part only. */
  model?: string
  /** docs/SCHEMA.md §1 — part only. Also says the part's source (pull / aftermarket / OEM). A part SKU written before grade absorbed the old SOURCE segment still carries a `source` field; nothing reads it, and it is deliberately left in place. */
  grade?: Grade
  /** docs/SCHEMA.md §1 — accessory brand, e.g. 'NEXOM'. Accessory only. */
  brand?: string
  /** docs/SCHEMA.md §1 — human-readable name shown at the counter, e.g. "USB-C cable, 1m". Accessory only. */
  displayName?: string
  /** docs/SCHEMA.md §1 — accessory category (fixed, short list, kept that way). Accessory only. */
  category?: AccessoryCategory
  /** docs/SCHEMA.md §1 — accessory variant, e.g. 'USBC1M'. Accessory only. */
  variant?: string
  /** docs/SCHEMA.md §1 — the manufacturer UPC/EAN printed on the box. Accessory only; unique when set, enforced via `skuBarcodeIndex`. null/absent means no barcode on this unit yet. */
  barcode?: string | null
  trackingMode: TrackingMode
  listPriceRetail: Cents
  listPriceTier1: Cents
  listPriceTier2: Cents
  listPriceTier3: Cents
  /** cents, used for teardown cost allocation. Part only — an accessory is never torn down, so it has no resale-share basis; omitted for an accessory SKU. */
  expectedResale?: Cents
  active: boolean
  /** docs/SCHEMA.md §8 — shows as a big one-tap button on the Sell screen. A doc written before this field existed has none; every reader treats that the same as false, no backfill. */
  quickAdd: boolean
}

/** `donors/{donorId}` */
/**
 * `donors/{donorId}` — docs/SCHEMA.md §22: no cost field lives here
 * anymore (moved to the sibling `donorCosts/{donorId}` doc, below) — a
 * staff account needs this doc to find a donor to tear down, but must
 * never browse what one cost. Written by the same transaction as its
 * `donorCosts` sibling, always (intakeDonor.ts, receivePhoneBatch.ts).
 */
export interface Donor {
  model: string
  imei: string
  imeiBlankReason: string
  purchaseDate: Timestamp
  source: DonorSource
  /** docs/SCHEMA.md §3 — kept for old data; new intake fills it with the supplier's name, snapshotted from `supplierId`. */
  supplierRef: string
  /** docs/SCHEMA.md §19 — the supplier this donor was bought from. A doc written before this field existed has none; every reader treats that the same as '', no backfill migration. */
  supplierId: string
  /** docs/SCHEMA.md §19 — the phoneBatches doc this donor came from, '' for a single-phone intake. Same no-backfill treatment as supplierId. */
  batchId: string
  condition: DonorCondition
  status: DonorStatus
  teardownId: string
  resoldBuyerId: string
  notes: string
}

/**
 * `donorCosts/{donorId}` — docs/SCHEMA.md §22. Manager/owner only
 * (firestore.rules); never read by anything a staff account can call.
 * One writer, same transaction as the `donors` doc it sits beside
 * (intakeDonor.ts, receivePhoneBatch.ts) — never written independently.
 */
export interface DonorCosts {
  purchaseCost: Cents
  purchaseCurrency: PurchaseCurrency
  fxRateUsed: number | null
  resoldPrice: Cents | null
  resoldDate: Timestamp | null
}

/** docs/SCHEMA.md §19 `suppliers.contact`. */
export interface SupplierContact {
  phone?: string
  email?: string
}

/** `suppliers/{supplierId}` — docs/SCHEMA.md §19. */
export interface Supplier {
  supplierId: string
  name: string
  country: string
  contact: SupplierContact
  notes: string
  active: boolean
}

/**
 * `phoneBatches/{batchId}` — a real stored doc, written by
 * receivePhoneBatch.ts (the comment that used to live here calling this
 * "not stored on the batch doc itself" was stale). docs/SCHEMA.md §22:
 * fxRate/totalPaid/totalCAD moved to the sibling `phoneBatchCosts`
 * doc — moot for *read* access today since the whole phoneBatches
 * collection is already manager+ only (firestore.rules), but split
 * anyway, both for consistency with every other cost-bearing collection
 * and so a future staff-facing feature reading phoneBatches (there isn't
 * one today) can't accidentally regain cost access just by existing.
 */
export interface PhoneBatch {
  batchId: string
  supplierId: string
  /** Snapshotted at receiving time — renaming the supplier later must never rewrite this. */
  supplierName: string
  /** User-entered — the day of the deal, not the day it was typed in. */
  purchaseDate: Timestamp
  currency: PurchaseCurrency
  phoneCount: number
  donorIds: string[]
  notes: string
  createdAt: Timestamp
}

/** `phoneBatchCosts/{batchId}` — docs/SCHEMA.md §22. One writer, same transaction as the `phoneBatches` doc (receivePhoneBatch.ts). */
export interface PhoneBatchCosts {
  /** Required (positive) when currency is 'USD'; null when currency is 'CAD'. */
  fxRate: number | null
  /** Batch total in the currency actually paid. */
  totalPaid: Cents
  /** Batch total in CAD — Σ this batch's donors' purchaseCost, asserted equal at write time. */
  totalCAD: Cents
}

/** `stockItems/{itemId}` — docs/SCHEMA.md §22: allocatedCost moved to the sibling `stockItemCosts/{itemId}` doc (brief's own example). soldPrice/soldDate stay here — that's revenue a staff account legitimately sees on its own just-completed sale, not a cost. */
export interface StockItem {
  itemId: string
  skuCode: string
  donorId: string | null
  /** The SKU's grade (Grade) — not the donor's condition (DonorCondition). */
  grade: Grade
  status: StockItemStatus
  location: string
  createdAt: Timestamp
  soldPrice: Cents | null
  soldDate: Timestamp | null
  buyerId: string
}

/** `stockItemCosts/{itemId}` — docs/SCHEMA.md §22. One writer, same transaction as the `stockItems` doc (teardown.ts). */
export interface StockItemCosts {
  allocatedCost: Cents
}

/** `bulkStock/{skuCode}` — docs/SCHEMA.md §22: avgLandedCost moved to the sibling `bulkStockCosts/{skuCode}` doc. */
export interface BulkStock {
  skuCode: string
  qtyOnHand: number
  lastReceivedAt: Timestamp
  reorderPoint: number
}

/** `bulkStockCosts/{skuCode}` — docs/SCHEMA.md §22. One writer per write path, same transaction as the `bulkStock` doc it sits beside (receiving.ts, processReturn.ts). */
export interface BulkStockCosts {
  avgLandedCost: Cents
}

/** One row of `teardowns.allocations` — sellable parts only. */
export interface TeardownAllocation {
  skuCode: string
  expectedResale: Cents
  sharePct: number
  allocatedCost: Cents
}

/** One row of `teardowns.scrapped`. */
export interface TeardownScrappedEntry {
  partType: PartType
  reason: string
}

/** One row of `teardowns.notHarvested`. */
export interface TeardownNotHarvestedEntry {
  partType: PartType
  reason: string
}

/** `teardowns/{teardownId}` — docs/SCHEMA.md §22: donorCost/allocations/costCheck moved to the sibling `teardownCosts/{teardownId}` doc — "Teardown: no allocated costs shown" to staff. */
export interface Teardown {
  teardownId: string
  donorId: string
  performedAt: Timestamp
  itemsCreated: string[]
  scrapped: TeardownScrappedEntry[]
  notHarvested: TeardownNotHarvestedEntry[]
}

/** `teardownCosts/{teardownId}` — docs/SCHEMA.md §22. One writer, same transaction as the `teardowns` doc (teardown.ts). */
export interface TeardownCosts {
  donorCost: Cents
  allocations: TeardownAllocation[]
  costCheck: Cents
}

/** `stockMovements/{movementId}` */
export interface StockMovement {
  movementId: string
  at: Timestamp
  type: MovementType
  skuCode: string | null
  itemId: string
  qty: number
  unitCost: Cents
  ref: string
  brand: MovementBrand
  note: string
}

export interface BuyerContact {
  email?: string
}

/** `buyers/{buyerId}` */
export interface Buyer {
  buyerId: string
  name: string
  type: BuyerType
  tier: BuyerTier
  terms: BuyerTerms
  contact: BuyerContact
  /** docs/SCHEMA.md §3 — default 'taxable'. A doc written before this field existed has none; every reader treats that the same as 'taxable', so no backfill migration is needed. */
  taxStatus: BuyerTaxStatus
  /** docs/SCHEMA.md §20 — ISO 3166-1 alpha-2, default 'CA'. A doc written before this field existed has none; every reader treats that the same as 'CA', no backfill. Never used to infer taxStatus — zero-rating a non-CA buyer is a tax decision a person makes explicitly, not something a country code implies. */
  country: string
}

/**
 * One row of `salesOrders.lines`. `itemId` is set for a serialized line,
 * omitted for a bulk line. docs/SCHEMA.md §22: `unitCost` no longer lives
 * here — it's on the sibling `salesOrderLineCosts/{orderId}.lineCosts[]`,
 * a parallel array at the same index as this one, since this is
 * MobiSource's own cost basis, never something the buyer paid or staff
 * needs for selling/reprinting.
 */
export interface OrderLine {
  skuCode: string
  itemId?: string
  qty: number
  /** The server-resolved catalog price (resolveLinePrice) before any discount — always present, even on an undiscounted line, where it equals unitPrice exactly. §21. */
  listUnitPrice: Cents
  /** The final per-unit price actually charged, after any line override and/or sale discount — this, not listUnitPrice, is what soldPrice/the ledger/margins/Donor ROI read. No separate discount amount is stored anywhere downstream of this. */
  unitPrice: Cents
  /** docs/SCHEMA.md §20 — the entered USD price for this line (a USD order is serialized-only, so qty is always 1 and this is also the line total). Omitted for a CAD order. unitPrice above is still the authoritative CAD figure every report reads; this is never derived from it. */
  unitPriceOriginal?: ForeignCents
}

/**
 * `salesOrderLineCosts/{orderId}` — docs/SCHEMA.md §22. `lineCosts[i]` is
 * line `i`'s unitCost, same index and length as the matching
 * `salesOrders/{orderId}.lines[]` — always written by the same
 * transaction, in the same order (createOrder.ts, confirmOrder.ts).
 */
export interface SalesOrderLineCosts {
  lineCosts: Cents[]
}

/** docs/SCHEMA.md §21 — one line's price override, as instructed by the client and recorded on the order. */
export interface OrderLineDiscount {
  /** Identifies which line this applies to — itemId for a serialized line, skuCode for a bulk line (bulkLines reject duplicate skuCodes, so skuCode alone is unambiguous there). */
  itemId?: string
  skuCode: string
  listUnitPrice: Cents
  overriddenUnitPrice: Cents
  reason: string
  /** Whether overriddenUnitPrice is below that line's unitCost — recorded for audit even though the client already warned and let the sale proceed; never blocks anything itself. */
  belowCost: boolean
  /** The staff uid that applied this override. */
  appliedBy: string
}

/** docs/SCHEMA.md §21 — a whole-sale discount, as instructed by the client and recorded on the order. */
export interface OrderSaleDiscount {
  type: 'amount' | 'percent'
  /** The typed value — cents for 'amount', basis-points-free whole/decimal percent for 'percent' (e.g. 10 means 10%). */
  value: number
  /** The actual cents knocked off the (post-override) subtotal — computed server-side from `value`, never trusted from the client. */
  amountCents: Cents
  reason: string
  appliedBy: string
}

/** docs/SCHEMA.md §21 — present only when at least one discount was applied; omitted entirely on an undiscounted order, so an old order and a new undiscounted order look identical. */
export interface OrderDiscounts {
  lineOverrides: OrderLineDiscount[]
  sale: OrderSaleDiscount | null
}

/** docs/SCHEMA.md §21 — one entry of `salesOrders.payments`. */
export interface Payment {
  method: PaymentMethod
  amount: Cents
}

/** `salesOrders/{orderId}` */
export interface SalesOrder {
  orderId: string
  buyerId: string
  lines: OrderLine[]
  subtotal: Cents
  /** Provisional (against the buyer's and config's current values) while status is 'quoted'; confirmOrder recomputes and freezes it — never touched again after that, even if the buyer's taxStatus or the configured rate later changes. */
  tax: Cents
  /** The rate actually applied, in basis points (1300 = 13%) — 0 if the buyer was exempt/zeroRated. Frozen at confirm time alongside `tax`. */
  taxRateBps: number
  /** The buyer's taxStatus as of confirm time, snapshotted for the same reason as taxRateBps. */
  taxStatus: BuyerTaxStatus
  /** docs/SCHEMA.md §23 — the buyer's country (ISO alpha-2) as of confirm, frozen like taxStatus so correcting a buyer's country later never moves a past sale between local and export. Absent on an order confirmed before this field existed (and on a still-'quoted' order) — reports fall back to the buyer's current country and mark the row estimated. */
  buyerCountry?: string
  total: Cents
  status: SalesOrderStatus
  createdAt: Timestamp
  /** Set by confirmOrder, once, the moment the sale actually happens — null while still 'quoted'. A wholesale quote can sit for days before confirm, so this (not createdAt) is what date-range reports (§16/§17/§18) group by; it never moves again after that first confirm. */
  confirmedAt: Timestamp | null
  /** Set by confirmOrder; null until confirmed, and stays null for an on-account order with no cash-register payment. docs/SCHEMA.md §21: still set (derived) when `payments` holds exactly one method, so an old reader that only knows this field keeps working; null when payments is empty (on-account) or spans more than one method. */
  paymentMethod: PaymentMethod | null
  /** docs/SCHEMA.md §21 — one or more payments covering `total` exactly. [] for an on-account order. A doc written before this field existed has none; every reader treats a missing/empty payments the same as the single `paymentMethod` payment (or no payment at all) via orderPayments() — never read this directly without that fallback. */
  payments: Payment[]
  /** docs/SCHEMA.md §21 — discounts applied at quote time. Omitted (undefined) when none were applied. */
  discounts?: OrderDiscounts
  /** docs/SCHEMA.md §20 — 'CAD' | 'USD'. A doc written before this field existed has none; every reader treats that the same as 'CAD', no backfill. Every money field above (subtotal/tax/total/lines[].unitPrice/unitCost) always means CAD cents regardless of this value — currency only changes which fields below are populated. */
  currency: PurchaseCurrency
  /** The rate used to convert this order's USD figures to CAD. Provisional at quote time, frozen at confirm — exactly like taxRateBps, and for the same reason: re-read fresh at the moment of actual sale, then never touched again. null for a CAD order. */
  fxRate: number | null
  /** The USD subtotal (Σ lines[].unitPriceOriginal) this order's CAD subtotal was converted from. null for a CAD order. */
  subtotalOriginal: ForeignCents | null
}

/** docs/SCHEMA.md §20. */
export type OrderCostType = 'shipping' | 'courier' | 'paymentFee' | 'other'

/**
 * `salesOrders/{orderId}/costs/{costId}` — one entry per cost added to a
 * sale. Append-only like stockMovements (§4): a correction is a new entry
 * with a negative amountCAD, never an edit to an existing one. Costs
 * usually arrive after confirm (a courier invoice, a PayPal fee statement),
 * so this can be written against a confirmed/shipped/paid order — never a
 * quoted or cancelled one.
 */
export interface OrderCost {
  costId: string
  orderId: string
  type: OrderCostType
  /** The currency the cost was actually incurred in. */
  currency: PurchaseCurrency
  /** The amount in `currency`'s own cents — CAD cents if currency is CAD, USD cents if currency is USD. Informational/snapshot only; amountCAD below is what every report reads. */
  amount: Cents | ForeignCents
  /** amount converted to CAD at the order's own frozen fxRate (1:1 if currency is CAD) — the only field reports ever sum. */
  amountCAD: Cents
  note: string
  addedAt: Timestamp
}

/** `teardownProfiles/{profileId}` */
export interface TeardownProfile {
  profileId: string
  model: string
  donorGrade: TeardownProfileGrade
  /** skuCodes of the parts that usually come out of a donor at this grade. */
  expectedParts: string[]
}

/** docs/SCHEMA.md §7 `bulkReceipts.shippingStatus`. */
export type ReceiptShippingStatus = 'included' | 'pending' | 'applied'

/** One row of `bulkReceipts.lines`. */
export interface BulkReceiptLine {
  skuCode: string
  supplierSku: string
  qty: number
  /** docs/SCHEMA.md §7 — the unit cost as entered, in the receipt's `currency` (CAD cents for a CAD receipt, USD cents for a USD one). Absent on lines written before receipts had a currency; read through receiptLineOriginalCost (receiptCurrency.ts), never directly. */
  unitCostOriginal?: Cents | ForeignCents
  /** LEGACY — only on lines written before receipts had a currency, all of which were USD. Never written now; read only through receiptLineOriginalCost's fallback. */
  unitCostUSD?: Cents
  /** The unit cost in CAD — unitCostOriginal converted at fxRate by receiptAmountToCAD, or as entered for a CAD receipt. */
  unitCostCAD: Cents
  /** Flat per-unit shipping override for oversized items in this line, in its own currency. Null if this line splits shipping like everyone else. */
  shippingOverrideCurrency: PurchaseCurrency | null
  shippingOverrideAmount: Cents | null
  shippingOverrideAmountCAD: Cents | null
  /** This line's total shipping share (qty × per-unit), in CAD. 0 while shippingStatus is 'pending'. */
  shippingAllocatedCAD: Cents
  /** unitCostCAD + this line's per-unit shipping share. Equals unitCostCAD while shippingStatus is 'pending'. */
  landedCostCAD: Cents
  /** Set only once shipping has been applied after being pending — how many of this line's units bulkStock still had on hand to absorb the correction into. */
  unitsCorrected: number | null
  /** Set only once shipping has been applied after being pending — the shipping cost for units of this line already sold before the correction landed; never charged back to those sales. */
  discrepancyCAD: Cents | null
}

/** `bulkReceipts/{receiptId}` — the audit trail: the invoice currency, fxRate and the original costs, so a wrong conversion is traceable after the fact. */
export interface BulkReceipt {
  receiptId: string
  /** docs/SCHEMA.md §7 — `suppliers/{supplierId}` this receipt is from. Absent on receipts written before receiving picked from the Suppliers list; those carry only the free-text `supplier`. */
  supplierId?: string
  /** For a receipt with a supplierId: a snapshot of that supplier's name at receiving time. For an older receipt: the free text typed then. */
  supplier: string
  invoiceRef: string
  /** docs/SCHEMA.md §7 — the invoice currency every line's unitCostOriginal is in. Absent on older receipts, which were all USD: read through receiptCurrency(), never directly. */
  currency?: PurchaseCurrency
  /** USD→CAD rate for every USD amount on this receipt (lines of a USD invoice, USD shipping or overrides). null only when nothing on the receipt is in USD — a CAD invoice with CAD (or still-pending) shipping. Always set on older receipts. */
  fxRate: number | null
  receivedAt: Timestamp
  shippingStatus: ReceiptShippingStatus
  shippingCurrency: PurchaseCurrency | null
  shippingTotal: Cents | null
  shippingTotalCAD: Cents | null
  shippingAppliedAt: Timestamp | null
  /** Σ lines[].discrepancyCAD — shipping cost from a late application that landed on already-sold units and was never absorbed. 0 unless that's happened. */
  totalDiscrepancyCAD: Cents
  /** HST actually paid on this shipment, in CAD — an input tax credit (docs/SCHEMA.md §17). 0 when none was charged (most overseas aftermarket imports); entered once at receiving time, never recomputed from unitCostCAD, since tax treatment isn't derivable from the landed cost alone. */
  hstPaidCAD: Cents
  lines: BulkReceiptLine[]
}

/** `supplierSkuMap/{mapId}` — doc ID is `sid_{supplierId}__{supplierSku slug}` going forward, or the legacy `{supplier name}__{supplierSku}` slug for mappings written before receipts had a supplierId (supplierSkuMapId.ts). Suppliers send their own part numbers; skuCode is what bulkStock/stockMovements always record. */
export interface SupplierSkuMap {
  /** Set on supplierId-keyed mappings; absent on legacy ones. */
  supplierId?: string
  /** Supplier name (snapshot on new mappings, the typed text on legacy ones). */
  supplier: string
  supplierSku: string
  skuCode: string
}

// ---------------------------------------------------------------------------
// `config` — reference values that change rarely and are never client-
// written (same staff-read/write:false shape as skus/teardownProfiles).
// Seeded via scripts/seed.ts for the emulator; a real deployment updates
// these directly via the admin SDK, the same way teardownProfiles is
// maintained — no in-app editor exists for either, and this task didn't
// ask for one.
// ---------------------------------------------------------------------------

/** One entry in `config/tax`'s rate history. */
export interface TaxRateEntry {
  /** The rate takes effect at this instant, inclusive, and holds until a later entry's effectiveFrom. */
  effectiveFrom: Timestamp
  /** Basis points — 1300 = 13%. Integer, so tax math never touches a float. */
  rateBps: number
}

/** `config/tax` — dated so a rate change never moves the tax already charged on a past order (see calculateTax.ts / SalesOrder.taxRateBps). */
export interface TaxConfig {
  rates: TaxRateEntry[]
}

/**
 * `config/sales` — docs/SCHEMA.md §22. Read by createOrder.ts whenever the
 * caller's role is 'staff' to enforce the server-side discount ceiling
 * ("Discount up to the staff limit... past the limit, or below cost" is
 * manager+). `defaultUsdCadRate` only ever pre-fills a USD order form —
 * never applied automatically, always re-entered/confirmed at confirm time
 * like every other fxRate in this app.
 */
export interface SalesConfig {
  staffDiscountLimitPct: number
  defaultUsdCadRate: number | null
  /** docs/SCHEMA.md §23 — report-time labour charge per torn-down phone, cents, default 0. Missing on a doc written before it existed (reads as 0). Never stored on, or subtracted from, any other number. */
  teardownLabourPerPhone?: Cents
}

/** `config/business` — shown on invoices (docs/SCHEMA.md §11). */
export interface BusinessConfig {
  legalName: string
  address: string
  email: string
  phone: string
  /** CRA HST registration number. */
  hstNumber: string
  /** Firebase Storage download URL for the uploaded logo. Optional; a doc written before Settings existed has none. */
  logoUrl?: string
}

// ---------------------------------------------------------------------------
// `invoices` (docs/SCHEMA.md §12) — a record, not a view. Everything on the
// doc is a snapshot taken when the invoice was issued: business details,
// buyer name/terms, and each line's human-readable description are copied
// in at issue time so a later edit to config/business, the buyer, or the
// SKU catalog can never retroactively change an already-issued invoice.
// subtotal/taxRateBps/tax/total are copied straight from the confirmed
// order, which is itself already frozen (§11) — never recomputed here.
// ---------------------------------------------------------------------------

/** One row of `invoices.lines`. */
export interface InvoiceLine {
  skuCode: string
  /** Composed at issue time from the SKU catalog, e.g. "SCRN · IP14P · Grade A" — snapshotted so a later SKU edit can't change an issued invoice. */
  description: string
  qty: number
  unitPrice: Cents
  lineTotal: Cents
  /** docs/SCHEMA.md §20 — copied from the order line's own unitPriceOriginal; omitted for a CAD order/line. Stored (not derived from unitPrice/fxRate at render time) because dividing back would not reconstruct the originally entered price exactly. */
  unitPriceOriginal?: ForeignCents
}

/** `invoices/{orderId}` — doc ID is the source order's orderId; one confirmed order has exactly one invoice, and this makes re-issuing idempotent (see issueInvoice.ts). */
export interface Invoice {
  invoiceId: string
  /** Sequential, gap-free, never reused — assigned from counters/invoices in the same transaction that creates this doc. */
  invoiceNumber: number
  orderId: string
  issuedAt: Timestamp
  business: BusinessConfig
  buyerName: string
  buyerTerms: BuyerTerms
  lines: InvoiceLine[]
  subtotal: Cents
  taxRateBps: number
  tax: Cents
  total: Cents
  /** docs/SCHEMA.md §20 — snapshotted from the order at issue time. A CAD invoice ('CAD', fxRate null) renders byte-identical to before this field existed; a USD invoice prints in USD using fxRate/subtotalOriginal/lines[].unitPriceOriginal, deriving tax/total in USD only for display (dividing the frozen CAD tax/total by fxRate), never stored. */
  currency: PurchaseCurrency
  fxRate: number | null
  subtotalOriginal: ForeignCents | null
}

/** `counters/invoices` — last invoice number issued; 0 (doc absent) before the first invoice. Read-and-incremented inside issueInvoice's transaction, so a failed issuance never consumes a number and a concurrent one can't collide. */
export interface InvoiceCounter {
  last: number
}

// ---------------------------------------------------------------------------
// `returns` / `creditNotes` (docs/SCHEMA.md §13) — a return is one event
// against a confirmed order, per line, each with its own reason and
// disposition. `stockItems.status: 'returned'` (§3) is reserved for a
// write-off return specifically — distinct from 'scrapped' (a teardown
// write-off that never sold), so a returned-and-written-off item is
// identifiable in reports as "sold, refunded, never recovered" rather than
// looking like it was never sold at all.
// ---------------------------------------------------------------------------

/** docs/SCHEMA.md §13 `returns.lines[].reason`. */
export type ReturnReason = 'DOA' | 'wrongPart' | 'changedMind'

/** docs/SCHEMA.md §13 `returns.lines[].disposition` — chosen per line, independent of reason. */
export type ReturnDisposition = 'restock' | 'writeOff'

/** One row of `returns.lines`. unitPrice/unitCost are snapshotted from the matching order line — never re-derived. */
export interface ReturnLine {
  skuCode: string
  /** Set for a serialized line (qty is always 1); omitted for a bulk line. */
  itemId?: string
  qty: number
  reason: ReturnReason
  disposition: ReturnDisposition
  unitPrice: Cents
  unitCost: Cents
  /** docs/SCHEMA.md §20 — copied from the order line's own unitPriceOriginal; omitted for a CAD order/line. */
  unitPriceOriginal?: ForeignCents
}

/** `returns/{returnId}` — auto-id, since one order can have several separate return events over time. */
export interface Return {
  returnId: string
  orderId: string
  lines: ReturnLine[]
  /** Σ unitPrice × qty across all returned lines — the refunded amount before tax, regardless of each line's disposition (a write-off still refunds the buyer; disposition only decides what happens to the physical/bulk unit). */
  subtotal: Cents
  /** Copied from the order's frozen taxRateBps — never re-looked-up, for the same reason an order's own tax is frozen (§11). */
  taxRateBps: number
  /** The proportional tax reversed — calculateTax() applied to this return's own subtotal at the order's frozen rate, not a fraction of the order's original tax (avoids compounding rounding across partial returns). */
  tax: Cents
  total: Cents
  createdAt: Timestamp
  /** docs/SCHEMA.md §20 — the order's own currency/fxRate, snapshotted at return time: a refund on a USD order uses that order's frozen rate, never today's. 'CAD'/null for a CAD order. */
  currency: PurchaseCurrency
  fxRate: number | null
}

/** One row of `creditNotes.lines` — same shape as an invoice line. */
export type CreditNoteLine = InvoiceLine

/** `creditNotes/{returnId}` — doc ID is the return event's own id (one return has exactly one credit note). A frozen record, like `invoices` — see issueInvoice.ts / processReturn.ts. */
export interface CreditNote {
  creditNoteId: string
  /** Sequential, gap-free, never reused — its own counter, separate from invoice numbers. */
  creditNoteNumber: number
  returnId: string
  orderId: string
  /** The invoice this credit note reverses, snapshotted from invoices/{orderId} at the moment of return. */
  invoiceNumber: number
  issuedAt: Timestamp
  business: BusinessConfig
  buyerName: string
  buyerTerms: BuyerTerms
  lines: CreditNoteLine[]
  subtotal: Cents
  taxRateBps: number
  tax: Cents
  total: Cents
  /** docs/SCHEMA.md §20 — snapshotted from the return/order, same reasoning as Return.currency/fxRate. */
  currency: PurchaseCurrency
  fxRate: number | null
}

/** `counters/creditNotes` — same shape and guarantee as InvoiceCounter, but its own independent sequence. */
export interface CreditNoteCounter {
  last: number
}

/** `expenses/{expenseId}` (docs/SCHEMA.md §17) — a recorded business expense with HST paid, the other source of input tax credits alongside bulkReceipts.hstPaidCAD. Auto-id, create-only — no update/delete path was asked for; a mistaken entry needs a correcting entry, same reasoning as an append-only ledger. */
export interface Expense {
  expenseId: string
  /** When the expense was incurred — user-supplied (like donors.purchaseDate), since it's normally recorded some time after the fact. */
  date: Timestamp
  description: string
  /** Total paid, in CAD cents, tax included. */
  amount: Cents
  /** The HST portion of `amount` — 0 if none was charged. */
  hstPaidCAD: Cents
  createdAt: Timestamp
}

/** `dailyCloses/{date}` (docs/SCHEMA.md §18) — doc ID is the closed date ('YYYY-MM-DD'), which is what locks a day: closeDay refuses to close the same date twice. A record, like an invoice — once written, never updated. */
export interface DailyClose {
  date: string
  /** The [from, to) window closeDay actually queried — kept for audit, since the window's local-midnight boundaries are supplied by the caller (see closeDay.ts). */
  from: Timestamp
  to: Timestamp
  cashSalesTotal: Cents
  cardSalesTotal: Cents
  eTransferSalesTotal: Cents
  /** What the cashier counted in the drawer. */
  countedCash: Cents
  /** countedCash - cashSalesTotal. Negative means short, positive means over. */
  cashVariance: Cents
  closedAt: Timestamp
}
