// FROZEN receipt types as of origin/main a2cc68e, for the *.legacy.ts copies
// only. The live types in src/lib/types.ts move on (currency, supplierId,
// unitCostOriginal); these must not, or the frozen code stops being what
// production ran before this change.
import type { Timestamp } from 'firebase-admin/firestore'
import type { Cents, PurchaseCurrency } from '../../src/lib/types.js'
export type { Cents, PurchaseCurrency, Sku, StockMovement, BulkStock, BulkStockCosts } from '../../src/lib/types.js'

export type ReceiptShippingStatus = 'included' | 'pending' | 'applied'

export interface BulkReceiptLine {
  skuCode: string
  supplierSku: string
  qty: number
  unitCostUSD: Cents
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
  supplier: string
  invoiceRef: string
  fxRate: number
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
  supplier: string
  supplierSku: string
  skuCode: string
}
