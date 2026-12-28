import { gradeLabel } from '../lib/labels'
import type { Sku } from '../types'

// Mirrors functions/src/lib/skuDescription.ts — duplicated rather than
// imported, same reasoning as resolveLinePrice.ts.

export type SkuForDescription = Pick<Sku, 'kind' | 'skuCode' | 'partType' | 'model' | 'grade' | 'brand' | 'displayName'>

export function skuDescription(sku: SkuForDescription): string {
  if ((sku.kind ?? 'part') === 'accessory') {
    return [sku.brand, sku.displayName].filter(Boolean).join(' ') || sku.skuCode
  }
  if (sku.partType && sku.model && sku.grade) {
    return `${sku.partType} · ${sku.model} · ${gradeLabel(sku.grade)}`
  }
  return sku.skuCode
}
