// docs/SCHEMA.md §1 — a scanned or typed numeral at the counter must never
// be ambiguous between a SKU number and a barcode: SKU numbers stay at 7
// digits or fewer (they start at 10001 and climb slowly), and a barcode
// must be at least 8 digits (every real UPC/EAN is 8-14), so the two
// ranges can never overlap.

const MAX_SKU_NUMBER_DIGITS = 7
export const MAX_SKU_NUMBER = 10 ** MAX_SKU_NUMBER_DIGITS - 1 // 9,999,999

const MIN_BARCODE_DIGITS = 8
const BARCODE_PATTERN = /^\d+$/

export function isValidSkuNumber(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_SKU_NUMBER
}

/**
 * A barcode is digits only (a UPC/EAN), at least MIN_BARCODE_DIGITS long —
 * long enough that it can never be mistaken for a SKU number. Whitespace
 * is not trimmed here; the caller decides whether to normalize before
 * validating, same as every other free-text field in this codebase.
 */
export function isValidBarcode(value: unknown): value is string {
  return typeof value === 'string' && BARCODE_PATTERN.test(value) && value.length >= MIN_BARCODE_DIGITS
}
