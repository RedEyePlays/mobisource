import type { Sku } from './types.js'

// ---------------------------------------------------------------------------
// docs/SCHEMA.md §1/§21 — one place that turns a SKU into the human-
// readable text shown wherever a SKU is shown (invoice/credit-note lines
// today; the cart and receipt use the frontend copy, src/pos/skuDescription.ts
// — duplicated for the same reason as resolveLinePrice.ts). A part and an
// accessory describe themselves differently; nothing else should have to
// know that branching.
// ---------------------------------------------------------------------------

export type SkuForDescription = Pick<Sku, 'kind' | 'skuCode' | 'partType' | 'model' | 'grade' | 'brand' | 'displayName'>

export function skuDescription(sku: SkuForDescription): string {
  if ((sku.kind ?? 'part') === 'accessory') {
    return [sku.brand, sku.displayName].filter(Boolean).join(' ') || sku.skuCode
  }
  if (sku.partType && sku.model && sku.grade) {
    return `${sku.partType} · ${sku.model} · Grade ${sku.grade}`
  }
  return sku.skuCode
}
