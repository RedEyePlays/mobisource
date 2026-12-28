/**
 * docs/SCHEMA.md §3 `skus.active` — the one "fully priced" rule. A SKU may
 * only be sellable once all four list prices are set and above $0: a $0
 * retail price is a free counter sale, a $0 tier a free wholesale sale.
 * activateSku refuses on it and scripts/importSkus.ts decides
 * active/inactive with it, so the two can never disagree.
 */
export const LIST_PRICE_FIELDS = ['listPriceRetail', 'listPriceTier1', 'listPriceTier2', 'listPriceTier3'] as const
export type ListPriceField = (typeof LIST_PRICE_FIELDS)[number]

/** The list prices that are missing, not a whole number of cents, or not above 0 — empty when the SKU is fully priced. */
export function unpricedListPrices(prices: Partial<Record<ListPriceField, unknown>>): ListPriceField[] {
  return LIST_PRICE_FIELDS.filter((field) => {
    const value = prices[field]
    return !(typeof value === 'number' && Number.isInteger(value) && value > 0)
  })
}
