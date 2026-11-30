import type { AccessoryCategory } from './types.js'

// Fixed, short list per docs/SCHEMA.md §1 — keep it that way, same
// reasoning as generateSkuCode.ts's PART_TYPES.
const CATEGORIES: readonly AccessoryCategory[] = ['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR']

const BRAND_VARIANT_PATTERN = /^[A-Z0-9]+$/

function isCategory(value: string): value is AccessoryCategory {
  return (CATEGORIES as readonly string[]).includes(value)
}

export interface GenerateAccessorySkuCodeInput {
  category: string
  brand: string
  variant: string
}

/**
 * Builds an accessory SKU code from field values per docs/SCHEMA.md §1:
 * MS-ACC-{CATEGORY}-{BRAND}-{VARIANT}. Never accept a typed code — generate
 * it, same reasoning as generateSkuCode.ts for a part. `ACC` in the second
 * segment is what keeps an accessory out of every part report that reads
 * PART by assuming it's one of the fixed PartType codes — it never is one.
 */
export function generateAccessorySkuCode({ category, brand, variant }: GenerateAccessorySkuCodeInput): string {
  if (!isCategory(category)) {
    throw new Error(`Unknown accessory category: ${category}`)
  }
  if (typeof brand !== 'string' || !BRAND_VARIANT_PATTERN.test(brand)) {
    throw new Error(`Invalid brand code: ${brand}`)
  }
  if (typeof variant !== 'string' || !BRAND_VARIANT_PATTERN.test(variant)) {
    throw new Error(`Invalid variant code: ${variant}`)
  }

  return `MS-ACC-${category}-${brand}-${variant}`
}
