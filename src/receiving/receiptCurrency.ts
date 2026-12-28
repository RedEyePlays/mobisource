// Display-side readers for a bulk receipt's currency, duplicated from
// functions/src/lib/receiptCurrency.ts (parity-tested). Readers only: the
// browser never converts a receipt amount to CAD — every CAD figure it shows
// was computed once, server-side, by receiptAmountToCAD and stored.
import type { BulkReceipt, BulkReceiptLine, PurchaseCurrency } from '../types'

/** Older receipts have no currency field; they were all USD invoices. */
export function receiptCurrency(receipt: Pick<BulkReceipt, 'currency'>): PurchaseCurrency {
  return receipt.currency ?? 'USD'
}

/** The cost a line was entered at, in its receipt's currency. The only reader of the legacy `unitCostUSD`. */
export function receiptLineOriginalCost(
  receipt: Pick<BulkReceipt, 'currency'>,
  line: Pick<BulkReceiptLine, 'unitCostOriginal' | 'unitCostUSD'>,
): { currency: PurchaseCurrency; unitCostOriginal: number } {
  const raw = line.unitCostOriginal ?? line.unitCostUSD
  if (raw == null) throw new Error('Receipt line has neither unitCostOriginal nor unitCostUSD.')
  return { currency: receiptCurrency(receipt), unitCostOriginal: raw }
}
