// The Products page's "Number existing SKUs" banner (see assignSkuNumbers in
// functions/src/lib/assignSkuNumbers.ts) — pulled out as pure functions so
// the count and copy can be unit tested without a DOM.

export function unnumberedSkuCount(skus: { skuNumber?: number | null }[]): number {
  return skus.filter((sku) => sku.skuNumber == null).length
}

export function unnumberedSkuBannerText(count: number): string {
  return count === 1 ? "1 SKU doesn't have a number yet." : `${count} SKUs don't have a number yet.`
}
