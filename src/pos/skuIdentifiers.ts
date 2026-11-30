// Mirrors functions/src/lib/skuIdentifiers.ts — duplicated rather than
// imported, same reasoning as resolveLinePrice.ts.

const MAX_SKU_NUMBER_DIGITS = 7
export const MAX_SKU_NUMBER = 10 ** MAX_SKU_NUMBER_DIGITS - 1 // 9,999,999

export function isValidSkuNumber(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_SKU_NUMBER
}
