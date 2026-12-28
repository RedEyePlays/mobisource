import type { Timestamp } from 'firebase/firestore'

// ---------------------------------------------------------------------------
// Money — docs/SCHEMA.md: "Store money as integer cents, not floats."
//
// Cents is branded so a plain `number` (e.g. a dollar amount) can never be
// passed where a money value is expected without an explicit conversion.
// Mirrors functions/src/lib/types.ts's Cents — duplicated rather than
// imported, since the frontend bundle and the functions codebase are
// deployed independently (see skus/SkuForm.tsx's enum-duplication note).
// ---------------------------------------------------------------------------

declare const CentsBrand: unique symbol
export type Cents = number & { readonly [CentsBrand]: true }

/** Asserts a plain number is a Cents value. The one place a bare number becomes money. */
export function cents(value: number): Cents {
  return value as Cents
}

// ---------------------------------------------------------------------------
// ForeignCents — docs/SCHEMA.md §20. A separate brand from Cents (never
// reused), so passing a USD amount where a CAD one is expected is a type
// error, not a bug report. Mirrors functions/src/lib/types.ts's ForeignCents.
// ---------------------------------------------------------------------------

declare const ForeignCentsBrand: unique symbol
export type ForeignCents = number & { readonly [ForeignCentsBrand]: true }

/** Asserts a plain number is a ForeignCents value (non-CAD currency cents). */
export function foreignCents(value: number): ForeignCents {
  return value as ForeignCents
}

// ---------------------------------------------------------------------------
// Enums — docs/SCHEMA.md. Duplicated from functions/src/lib/types.ts for the
// same reason as above.
// ---------------------------------------------------------------------------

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

/** docs/SCHEMA.md §1 — a part's grade, which also says its source: A/B/C pull, N/INC/OLED aftermarket, OEM genuine new. */
export type Grade = 'A' | 'B' | 'C' | 'N' | 'INC' | 'OLED' | 'OEM'
export type TrackingMode = 'serialized' | 'bulk'
export type DonorCondition = 'A' | 'B' | 'C' | 'D'
export type DonorSource = 'local' | 'china' | 'trade-in'
export type PurchaseCurrency = 'CAD' | 'USD'
export type DonorStatus = 'intact' | 'tornDown' | 'resoldWhole'
export type StockItemStatus = 'inStock' | 'reserved' | 'sold' | 'scrapped' | 'returned'
export type BuyerType = 'repairShop' | 'broker' | 'exporter' | 'retail'
export type BuyerTier = 'standard' | 'preferred' | 'partner'
export type BuyerTerms = 'prepay' | 'net7' | 'net15'
export type BuyerTaxStatus = 'taxable' | 'exempt' | 'zeroRated'
export type SalesOrderStatus = 'quoted' | 'confirmed' | 'shipped' | 'paid' | 'cancelled'
export type PaymentMethod = 'cash' | 'card' | 'eTransfer'
export type TeardownProfileGrade = 'AB' | 'CD'
export type SkuKind = 'part' | 'accessory'
export type AccessoryCategory = 'CABL' | 'ADPT' | 'CASE' | 'PROT' | 'BATT' | 'OTHR'
export type ReturnReason = 'DOA' | 'wrongPart' | 'changedMind'
export type ReturnDisposition = 'restock' | 'writeOff'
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
export type MovementBrand = 'mobisource' | 'flipthattech'

// ---------------------------------------------------------------------------
// Firestore document shapes actually read/written by the frontend.
// ---------------------------------------------------------------------------

export interface Sku {
  skuCode: string
  /** 'part' | 'accessory'. Missing on an old doc reads as 'part'. */
  kind: SkuKind
  skuNumber: number
  /** Part only. */
  partType?: PartType
  /** Part only. */
  model?: string
  /** Part only. Also says the part's source — see sourceFromGrade (src/lib/labels.ts). Older part docs still carry a `source` field; nothing reads it. */
  grade?: Grade
  /** Accessory only. */
  brand?: string
  /** Accessory only. */
  displayName?: string
  /** Accessory only. */
  category?: AccessoryCategory
  /** Accessory only. */
  variant?: string
  /** Accessory only. */
  barcode?: string | null
  trackingMode: TrackingMode
  listPriceRetail: Cents
  listPriceTier1: Cents
  listPriceTier2: Cents
  listPriceTier3: Cents
  /** Part only — teardown cost allocation. */
  expectedResale?: Cents
  active: boolean
  /** Shows as a big one-tap button on the Sell screen. Missing on an old doc reads as false. */
  quickAdd: boolean
}

export interface Donor {
  id: string
  model: string
  imei: string
  imeiBlankReason: string
  purchaseDate: Timestamp
  source: DonorSource
  supplierRef: string
  supplierId: string
  batchId: string
  condition: DonorCondition
  status: DonorStatus
  teardownId: string
  resoldBuyerId: string
  notes: string
}

/** `donorCosts/{donorId}` — docs/SCHEMA.md §22. Manager/owner only; staff never fetches this collection. */
export interface DonorCosts {
  purchaseCost: Cents
  purchaseCurrency: PurchaseCurrency
  fxRateUsed: number | null
  resoldPrice: Cents | null
  resoldDate: Timestamp | null
}

export interface SupplierContact {
  phone?: string
  email?: string
}

export interface Supplier {
  supplierId: string
  name: string
  country: string
  contact: SupplierContact
  notes: string
  active: boolean
}

export interface PhoneBatch {
  batchId: string
  supplierId: string
  supplierName: string
  purchaseDate: Timestamp
  currency: PurchaseCurrency
  phoneCount: number
  donorIds: string[]
  notes: string
  createdAt: Timestamp
}

/** `phoneBatchCosts/{batchId}` — docs/SCHEMA.md §22. */
export interface PhoneBatchCosts {
  fxRate: number | null
  totalPaid: Cents
  totalCAD: Cents
}

export interface StockItem {
  id: string
  itemId: string
  skuCode: string
  donorId: string | null
  grade: Grade
  status: StockItemStatus
  location: string
  createdAt: Timestamp
  soldPrice: Cents | null
  soldDate: Timestamp | null
  buyerId: string
}

/** `stockItemCosts/{itemId}` — docs/SCHEMA.md §22. */
export interface StockItemCosts {
  allocatedCost: Cents
}

export interface BulkStock {
  skuCode: string
  qtyOnHand: number
  lastReceivedAt: Timestamp
  reorderPoint: number
}

/** `bulkStockCosts/{skuCode}` — docs/SCHEMA.md §22. */
export interface BulkStockCosts {
  avgLandedCost: Cents
}

export type ReceiptShippingStatus = 'included' | 'pending' | 'applied'

export interface BulkReceiptLine {
  skuCode: string
  supplierSku: string
  qty: number
  /** docs/SCHEMA.md §7 — unit cost as entered, in the receipt's currency. Absent on older lines; read via receiptLineOriginalCost, never directly. */
  unitCostOriginal?: number
  /** LEGACY — only on lines from before receipts had a currency (all USD). Read only via receiptLineOriginalCost. */
  unitCostUSD?: Cents
  unitCostCAD: Cents
  shippingOverrideCurrency: PurchaseCurrency | null
  shippingOverrideAmount: Cents | null
  shippingOverrideAmountCAD: Cents | null
  shippingAllocatedCAD: Cents
  landedCostCAD: Cents
  unitsCorrected: number | null
  discrepancyCAD: Cents | null
}

export interface BulkReceipt {
  receiptId: string
  /** docs/SCHEMA.md §7 — absent on receipts from before receiving picked from the Suppliers list. */
  supplierId?: string
  /** Name snapshot (receipts with a supplierId) or the free text typed then (older receipts). */
  supplier: string
  invoiceRef: string
  /** Absent on older receipts, which were all USD — read via receiptCurrency(). */
  currency?: PurchaseCurrency
  /** null only when nothing on the receipt is in USD. */
  fxRate: number | null
  receivedAt: Timestamp
  shippingStatus: ReceiptShippingStatus
  shippingCurrency: PurchaseCurrency | null
  shippingTotal: Cents | null
  shippingTotalCAD: Cents | null
  shippingAppliedAt: Timestamp | null
  totalDiscrepancyCAD: Cents
  hstPaidCAD: Cents
  lines: BulkReceiptLine[]
}

export interface SupplierSkuMap {
  /** Set on supplierId-keyed mappings; absent on legacy name-keyed ones. */
  supplierId?: string
  supplier: string
  supplierSku: string
  skuCode: string
}

export interface BuyerContact {
  email?: string
}

export interface Buyer {
  buyerId: string
  name: string
  type: BuyerType
  tier: BuyerTier
  terms: BuyerTerms
  contact: BuyerContact
  taxStatus: BuyerTaxStatus
  country: string
}

export interface OrderLine {
  skuCode: string
  itemId?: string
  qty: number
  /** The server-resolved catalog price before any discount — always present. */
  listUnitPrice: Cents
  /** The final per-unit price actually charged, after any discount. */
  unitPrice: Cents
  /** docs/SCHEMA.md §20 — the entered USD price for this line. Omitted for a CAD order. unitPrice is still the authoritative CAD figure every report reads. */
  unitPriceOriginal?: ForeignCents
}

/** `salesOrderLineCosts/{orderId}` — docs/SCHEMA.md §22. `lineCosts[i]` is line `i`'s unitCost, same index/length as `salesOrders/{orderId}.lines[]`. Manager/owner only. */
export interface SalesOrderLineCosts {
  lineCosts: Cents[]
}

/** docs/SCHEMA.md §21 — one line's price override. */
export interface OrderLineDiscount {
  itemId?: string
  skuCode: string
  listUnitPrice: Cents
  overriddenUnitPrice: Cents
  reason: string
  belowCost: boolean
  appliedBy: string
}

/** docs/SCHEMA.md §21 — a whole-sale discount. */
export interface OrderSaleDiscount {
  type: 'amount' | 'percent'
  value: number
  amountCents: Cents
  reason: string
  appliedBy: string
}

/** docs/SCHEMA.md §21 — present only when at least one discount was applied. */
export interface OrderDiscounts {
  lineOverrides: OrderLineDiscount[]
  sale: OrderSaleDiscount | null
}

/** docs/SCHEMA.md §21 — one entry of `salesOrders.payments`. */
export interface Payment {
  method: PaymentMethod
  amount: Cents
}

export interface SalesOrder {
  orderId: string
  buyerId: string
  lines: OrderLine[]
  subtotal: Cents
  tax: Cents
  taxRateBps: number
  taxStatus: BuyerTaxStatus
  /** docs/SCHEMA.md §23 — frozen at confirm. Missing on older orders; reports fall back to the buyer's current country, marked estimated. */
  buyerCountry?: string
  total: Cents
  status: SalesOrderStatus
  createdAt: Timestamp
  confirmedAt: Timestamp | null
  /** Still set (derived) when payments holds exactly one method; null when payments is empty (on-account) or spans more than one method. */
  paymentMethod: PaymentMethod | null
  /** docs/SCHEMA.md §21 — one or more payments covering total exactly; [] for an on-account order. Missing/empty on an old doc — never read directly without orderPayments(). */
  payments: Payment[]
  /** docs/SCHEMA.md §21 — present only when at least one discount was applied. */
  discounts?: OrderDiscounts
  /** docs/SCHEMA.md §20 — missing means 'CAD', no backfill. subtotal/tax/total/lines[].unitPrice/unitCost always mean CAD cents regardless of this value. */
  currency: PurchaseCurrency
  /** Frozen at confirm, like taxRateBps. null for a CAD order. */
  fxRate: number | null
  /** The USD subtotal this order's CAD subtotal was converted from. null for a CAD order. */
  subtotalOriginal: ForeignCents | null
}

/** docs/SCHEMA.md §20. */
export type OrderCostType = 'shipping' | 'courier' | 'paymentFee' | 'other'

/** `salesOrders/{orderId}/costs/{costId}` — append-only; a correction is a new entry with a negative amountCAD, never an edit. */
export interface OrderCost {
  costId: string
  orderId: string
  type: OrderCostType
  currency: PurchaseCurrency
  amount: Cents | ForeignCents
  amountCAD: Cents
  note: string
  addedAt: Timestamp
}

export interface ReturnLine {
  skuCode: string
  /** Set for a serialized line (qty is always 1); omitted for a bulk line. */
  itemId?: string
  qty: number
  reason: ReturnReason
  disposition: ReturnDisposition
  unitPrice: Cents
  unitCost: Cents
  unitPriceOriginal?: ForeignCents
}

/** `returns/{returnId}` — auto-id, since one order can have several separate return events over time. Mirrors functions/src/lib/types.ts's Return. */
export interface Return {
  returnId: string
  orderId: string
  lines: ReturnLine[]
  subtotal: Cents
  taxRateBps: number
  tax: Cents
  total: Cents
  createdAt: Timestamp
  currency: PurchaseCurrency
  fxRate: number | null
}

export interface TeardownAllocation {
  skuCode: string
  expectedResale: Cents
  sharePct: number
  allocatedCost: Cents
}

export interface TeardownScrappedEntry {
  partType: PartType
  reason: string
}

export interface TeardownNotHarvestedEntry {
  partType: PartType
  reason: string
}

export interface Teardown {
  teardownId: string
  donorId: string
  performedAt: Timestamp
  itemsCreated: string[]
  scrapped: TeardownScrappedEntry[]
  notHarvested: TeardownNotHarvestedEntry[]
}

/** `teardownCosts/{teardownId}` — docs/SCHEMA.md §22. */
export interface TeardownCosts {
  donorCost: Cents
  allocations: TeardownAllocation[]
  costCheck: Cents
}

export interface TeardownProfile {
  profileId: string
  model: string
  donorGrade: TeardownProfileGrade
  expectedParts: string[]
}

export interface TaxRateEntry {
  effectiveFrom: Timestamp
  rateBps: number
}

export interface TaxConfig {
  rates: TaxRateEntry[]
}

export interface BusinessConfig {
  legalName: string
  address: string
  email: string
  phone: string
  hstNumber: string
  logoUrl?: string
}

export interface SalesConfig {
  staffDiscountLimitPct: number
  defaultUsdCadRate: number | null
  /** docs/SCHEMA.md §23 — report-time only, cents; missing reads as 0. */
  teardownLabourPerPhone?: Cents
}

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

export interface Expense {
  expenseId: string
  date: Timestamp
  description: string
  amount: Cents
  hstPaidCAD: Cents
  createdAt: Timestamp
}

export interface DailyClose {
  date: string
  from: Timestamp
  to: Timestamp
  cashSalesTotal: Cents
  cardSalesTotal: Cents
  eTransferSalesTotal: Cents
  countedCash: Cents
  cashVariance: Cents
  closedAt: Timestamp
}
