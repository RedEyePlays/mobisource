import type { Grade, Sku } from './types.js'

// ---------------------------------------------------------------------------
// docs/SCHEMA.md §1/§21 — one place that turns a SKU into the human-
// readable text shown wherever a SKU is shown (invoice/credit-note lines
// today; the cart and receipt use the frontend copy, src/pos/skuDescription.ts
// — duplicated for the same reason as resolveLinePrice.ts). A part and an
// accessory describe themselves differently; nothing else should have to
// know that branching.
// ---------------------------------------------------------------------------

// Mirrors GRADE_LABELS in src/lib/labels.ts (the frontend's label
// formatters); gradeLabelParity.test.ts checks the two agree.
const GRADE_LABELS: Record<Grade, string> = {
  A: 'Grade A',
  B: 'Grade B',
  C: 'Grade C',
  N: 'New',
  INC: 'Incell',
  OLED: 'Soft OLED',
  OEM: 'OEM',
}

/** A grade as people read it: 'Grade A', 'Incell', 'Soft OLED'. An unknown value is shown as-is. */
export function gradeLabel(grade: string): string {
  return GRADE_LABELS[grade as Grade] ?? grade
}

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
