// People-readable labels for the raw codes and status enums stored in
// Firestore (docs/SCHEMA.md §1/§3). One formatter module, used everywhere
// a code would otherwise render as itself — an unrecognized code always
// falls back to the raw string rather than throwing, since the part/model
// lists here are illustrative, not exhaustive (SCHEMA.md §1: "one
// canonical code per model" is a convention, not a closed enum).

import type {
  AccessoryCategory,
  BuyerTaxStatus,
  DonorStatus,
  Grade,
  ReceiptShippingStatus,
  SalesOrderStatus,
  Sku,
  SkuKind,
  StockItemStatus,
} from '../types'

// docs/SCHEMA.md §1 part-code table.
const PART_LABELS: Record<string, string> = {
  SCRN: 'Screen',
  LOGIC: 'Motherboard',
  HOUSASM: 'Housing assembly',
  HOUS: 'Housing',
  BGLS: 'Back glass',
  BATT: 'Battery',
  CAMR: 'Rear camera',
  CAMF: 'Front camera',
  CHRG: 'Charging port',
  NFC: 'NFC flex',
  SPKR: 'Loudspeaker',
  EARP: 'Earpiece speaker',
  PROX: 'Proximity sensor',
  FLSH: 'Flash',
  TAPT: 'Taptic engine',
}

// A representative set of model codes, following the MODEL segment's own
// convention (docs/SCHEMA.md §1) — not exhaustive. Any model entered that
// isn't listed here still works everywhere else in the app; it just shows
// its raw code instead of a friendly name.
const MODEL_LABELS: Record<string, string> = {
  IPSE: 'iPhone SE',
  IP11: 'iPhone 11',
  IP11P: 'iPhone 11 Pro',
  IP11PM: 'iPhone 11 Pro Max',
  IP12: 'iPhone 12',
  IP12MINI: 'iPhone 12 Mini',
  IP12P: 'iPhone 12 Pro',
  IP12PM: 'iPhone 12 Pro Max',
  IP13: 'iPhone 13',
  IP13MINI: 'iPhone 13 Mini',
  IP13P: 'iPhone 13 Pro',
  IP13PM: 'iPhone 13 Pro Max',
  IP14: 'iPhone 14',
  IP14PLUS: 'iPhone 14 Plus',
  IP14P: 'iPhone 14 Pro',
  IP14PM: 'iPhone 14 Pro Max',
  IP15: 'iPhone 15',
  IP15PLUS: 'iPhone 15 Plus',
  IP15P: 'iPhone 15 Pro',
  IP15PM: 'iPhone 15 Pro Max',
  IP16: 'iPhone 16',
  IP16PLUS: 'iPhone 16 Plus',
  IP16P: 'iPhone 16 Pro',
  IP16PM: 'iPhone 16 Pro Max',
  S21: 'Galaxy S21',
  S21U: 'Galaxy S21 Ultra',
  S22: 'Galaxy S22',
  S22U: 'Galaxy S22 Ultra',
  S23: 'Galaxy S23',
  S23U: 'Galaxy S23 Ultra',
  S24: 'Galaxy S24',
  S24U: 'Galaxy S24 Ultra',
  S25: 'Galaxy S25',
  S25U: 'Galaxy S25 Ultra',
  S26: 'Galaxy S26',
  S26U: 'Galaxy S26 Ultra',
  FOLD4: 'Galaxy Z Fold4',
  FOLD5: 'Galaxy Z Fold5',
  FOLD6: 'Galaxy Z Fold6',
  FOLD7: 'Galaxy Z Fold7',
  FOLD8: 'Galaxy Z Fold8',
  FLIP4: 'Galaxy Z Flip4',
  FLIP5: 'Galaxy Z Flip5',
  FLIP6: 'Galaxy Z Flip6',
  FLIP7: 'Galaxy Z Flip7',
}

const GRADE_LABELS: Record<Grade, string> = {
  A: 'Grade A',
  B: 'Grade B',
  C: 'Grade C',
  N: 'New',
  INC: 'Incell',
  OLED: 'Soft OLED',
  OEM: 'OEM',
}

const ACCESSORY_CATEGORY_LABELS: Record<AccessoryCategory, string> = {
  CABL: 'Cable',
  ADPT: 'Adapter',
  CASE: 'Case',
  PROT: 'Screen protector',
  BATT: 'Battery',
  OTHR: 'Accessory',
}

const STOCK_ITEM_STATUS_LABELS: Record<StockItemStatus, string> = {
  inStock: 'In stock',
  reserved: 'Reserved',
  sold: 'Sold',
  scrapped: 'Scrapped',
  returned: 'Returned',
}

const DONOR_STATUS_LABELS: Record<DonorStatus, string> = {
  intact: 'Intact',
  tornDown: 'Torn down',
  resoldWhole: 'Resold whole',
}

const SALES_ORDER_STATUS_LABELS: Record<SalesOrderStatus, string> = {
  quoted: 'Quoted',
  confirmed: 'Confirmed',
  shipped: 'Shipped',
  paid: 'Paid',
  cancelled: 'Cancelled',
}

const BUYER_TAX_STATUS_LABELS: Record<BuyerTaxStatus, string> = {
  taxable: 'Taxable',
  exempt: 'Exempt',
  zeroRated: 'Zero-rated',
}

const RECEIPT_SHIPPING_STATUS_LABELS: Record<ReceiptShippingStatus, string> = {
  included: 'Included',
  pending: 'Pending',
  applied: 'Applied',
}

const SKU_KIND_LABELS: Record<SkuKind, string> = {
  part: 'Part',
  accessory: 'Accessory',
}

/** Falls back to the raw code — these maps are illustrative, not exhaustive. */
export function partTypeLabel(partType: string): string {
  return PART_LABELS[partType] ?? partType
}

export function modelLabel(model: string): string {
  return MODEL_LABELS[model] ?? model
}

export function gradeLabel(grade: string): string {
  return GRADE_LABELS[grade as Grade] ?? grade
}

/**
 * Where a part came from, derived from its grade (docs/SCHEMA.md §1) — the
 * one place this is decided; SKUs no longer store a source. A/B/C are
 * pulls, N/INC/OLED aftermarket, OEM genuine new. Returns null for an
 * unknown grade rather than guessing.
 */
export function sourceFromGrade(grade: string): 'Pull' | 'Aftermarket' | 'OEM' | null {
  switch (grade as Grade) {
    case 'A':
    case 'B':
    case 'C':
      return 'Pull'
    case 'N':
    case 'INC':
    case 'OLED':
      return 'Aftermarket'
    case 'OEM':
      return 'OEM'
    default:
      return null
  }
}

export function accessoryCategoryLabel(category: string): string {
  return ACCESSORY_CATEGORY_LABELS[category as AccessoryCategory] ?? category
}

export function stockItemStatusLabel(status: string): string {
  return STOCK_ITEM_STATUS_LABELS[status as StockItemStatus] ?? status
}

export function donorStatusLabel(status: string): string {
  return DONOR_STATUS_LABELS[status as DonorStatus] ?? status
}

export function salesOrderStatusLabel(status: string): string {
  return SALES_ORDER_STATUS_LABELS[status as SalesOrderStatus] ?? status
}

export function buyerTaxStatusLabel(status: string): string {
  return BUYER_TAX_STATUS_LABELS[status as BuyerTaxStatus] ?? status
}

export function receiptShippingStatusLabel(status: string): string {
  return RECEIPT_SHIPPING_STATUS_LABELS[status as ReceiptShippingStatus] ?? status
}

export function skuKindLabel(kind: string): string {
  return SKU_KIND_LABELS[kind as SkuKind] ?? kind
}

/**
 * A part SKU reads as "iPhone 14 Pro · Screen · Grade A"; an accessory as
 * its brand + display name. Falls back to the raw skuCode if a required
 * field is missing (matches skuDescription's own fallback shape).
 */
export function skuLabel(
  sku: Partial<Pick<Sku, 'kind' | 'model' | 'partType' | 'grade' | 'brand' | 'displayName'>> &
    Pick<Sku, 'skuCode'>,
): string {
  if ((sku.kind ?? 'part') === 'accessory') {
    if (sku.brand && sku.displayName) return `${sku.brand} ${sku.displayName}`
    return sku.skuCode
  }
  if (sku.model && sku.partType && sku.grade) {
    return `${modelLabel(sku.model)} · ${partTypeLabel(sku.partType)} · ${gradeLabel(sku.grade)}`
  }
  return sku.skuCode
}

/** "Nov 29" for this year, "Nov 29, 2025" for an older one. */
export function formatDate(date: Date, now: Date = new Date()): string {
  const sameYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  })
}

/**
 * 12-hour clock, lowercase am/pm, no leading space — "7:45pm". Built by
 * hand rather than via toLocaleTimeString, whose am/pm spelling ("a.m.",
 * narrow no-break space before it, ...) varies by ICU data and isn't
 * worth depending on for two fixed words.
 */
export function formatTime(date: Date): string {
  const hours24 = date.getHours()
  const minutes = date.getMinutes().toString().padStart(2, '0')
  const period = hours24 < 12 ? 'am' : 'pm'
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12
  return `${hours12}:${minutes}${period}`
}

/**
 * "2 days ago" / "Just now" / "in 3 days" for anything within the last/next
 * week; falls back to formatDate beyond that, since "47 days ago" reads
 * worse than a plain date.
 */
export function formatRelativeDate(date: Date, now: Date = new Date()): string {
  const diffMs = now.getTime() - date.getTime()
  const dayMs = 1000 * 60 * 60 * 24
  const days = Math.round(diffMs / dayMs)

  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days === -1) return 'Tomorrow'
  if (days > 1 && days <= 6) return `${days} days ago`
  if (days < -1 && days >= -6) return `in ${-days} days`
  return formatDate(date, now)
}

/**
 * A short, readable label for an order — "#10042"-style when a numeric
 * identity exists, otherwise a trimmed/muted doc ID. Sales orders don't
 * carry a sequential number today (only SKUs do, docs/SCHEMA.md §21), so
 * this currently always falls through to the trimmed-ID path; it exists
 * as the one place that decision is made, so a future numbered order ID
 * only has to change here.
 */
export function orderLabel(orderId: string): string {
  return shortId(orderId)
}

/** The last 6 characters of a Firestore auto-ID, prefixed — enough to be
 * unique-looking at a glance without printing the whole opaque string. */
export function shortId(id: string): string {
  if (id.length <= 8) return id
  return `…${id.slice(-6)}`
}
