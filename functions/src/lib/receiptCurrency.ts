import { cents, foreignCents } from './types.js'
import type { Cents, ForeignCents, PurchaseCurrency } from './types.js'

/**
 * docs/SCHEMA.md §7 — the ONE place a bulk receipt amount becomes CAD.
 * receiveBulkShipment (line costs, shipping, overrides) and
 * applyReceiptShipping (late shipping, overrides) both call this; nothing
 * else converts a receipt amount. The formula is exactly the one both used
 * before receipts had a currency — round(amount × fxRate) for USD, the
 * amount itself for CAD — so a USD receipt's CAD figures are unchanged
 * (see functions/test/receiveSnapshot.integration.test.ts).
 */
export function receiptAmountToCAD(
  amount: Cents | ForeignCents,
  currency: PurchaseCurrency,
  fxRate: number | null,
): Cents {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new Error('A receipt amount must be a non-negative integer (cents).')
  }
  if (currency === 'CAD') return cents(amount)
  if (!(typeof fxRate === 'number' && Number.isFinite(fxRate) && fxRate > 0)) {
    throw new Error('A USD amount needs a positive fxRate to convert to CAD.')
  }
  return cents(Math.round(amount * fxRate))
}

/** The receipt-level fields a line's original cost depends on. Old receipts have no `currency`. */
export interface ReceiptCurrencyFields {
  currency?: PurchaseCurrency
}

/** The line-level fields. New lines carry `unitCostOriginal`; lines written before receipts had a currency carry only `unitCostUSD`. */
export interface ReceiptLineCostFields {
  unitCostOriginal?: number
  unitCostUSD?: number
}

/**
 * A receipt's invoice currency. A receipt written before this field existed
 * has none — every one of those was a USD invoice (§7), so it reads as USD.
 * No backfill.
 */
export function receiptCurrency(receipt: ReceiptCurrencyFields): PurchaseCurrency {
  return receipt.currency ?? 'USD'
}

/**
 * The cost a line was entered at, in its receipt's currency. The legacy
 * fallback lives here and only here: `unitCostUSD` is read nowhere else.
 */
export function receiptLineOriginalCost(
  receipt: ReceiptCurrencyFields,
  line: ReceiptLineCostFields,
): { currency: PurchaseCurrency; unitCostOriginal: Cents | ForeignCents } {
  const currency = receiptCurrency(receipt)
  const raw = line.unitCostOriginal ?? line.unitCostUSD
  if (raw == null) {
    throw new Error('Receipt line has neither unitCostOriginal nor unitCostUSD.')
  }
  return { currency, unitCostOriginal: currency === 'CAD' ? cents(raw) : foreignCents(raw) }
}

/** A receipt line's unit cost in CAD: its original cost converted at the receipt's rate. */
export function receiptLineUnitCostCAD(
  receipt: ReceiptCurrencyFields & { fxRate: number | null },
  line: ReceiptLineCostFields,
): Cents {
  const { currency, unitCostOriginal } = receiptLineOriginalCost(receipt, line)
  return receiptAmountToCAD(unitCostOriginal, currency, receipt.fxRate)
}

/**
 * Whether a receipt needs an fxRate at all: always for a USD invoice, and for
 * a CAD invoice only when some shipping amount on it is in USD.
 */
export function receiptNeedsFxRate(
  currency: PurchaseCurrency,
  otherAmountCurrencies: readonly (PurchaseCurrency | null | undefined)[],
): boolean {
  return currency === 'USD' || otherAmountCurrencies.some((c) => c === 'USD')
}
