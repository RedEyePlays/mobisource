import type { BulkStock, Cents, Sku, SkuKind, TrackingMode } from '../types'

/**
 * Pure filtering/derivation for the Products page (one row per SKU — the
 * catalog and its stock together). Kept free of Firestore so it can be
 * unit-tested and so the page's per-render work stays an in-memory pass
 * over the already-loaded catalog.
 */

export type KindView = 'all' | SkuKind

export interface ProductFilters {
  query: string
  kind: KindView
  /** 'cat:<AccessoryCategory>' or 'pt:<PartType>' — prefixed because BATT is both an accessory category and a part type. */
  group: string | null
  model: string | null
  tracking: TrackingMode | null
  status: 'active' | 'inactive' | null
  lowStock: boolean
}

export const DEFAULT_FILTERS: ProductFilters = {
  query: '',
  kind: 'all',
  group: null,
  model: null,
  tracking: null,
  status: 'active',
  lowStock: false,
}

export function kindOf(sku: Pick<Sku, 'kind'>): SkuKind {
  return sku.kind ?? 'part'
}

/** The category (accessory) or part type (part) a SKU files under, as a FilterPill value. */
export function groupKey(sku: Pick<Sku, 'kind' | 'category' | 'partType'>): string | null {
  if (kindOf(sku) === 'accessory') return sku.category ? `cat:${sku.category}` : null
  return sku.partType ? `pt:${sku.partType}` : null
}

/** Search by name, SKU number, code or barcode (plus brand/model, which make up the name). */
export function matchesQuery(sku: Sku, label: string, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  return [label, String(sku.skuNumber ?? ''), sku.skuCode, sku.barcode ?? '', sku.brand ?? '', sku.model ?? '']
    .some((field) => field.toLowerCase().includes(q))
}

/**
 * Low stock, the same test Home's "Needs attention" uses: a bulk SKU with a
 * bulkStock doc whose qtyOnHand has reached its reorderPoint. A serialized
 * SKU has no reorder point, and a bulk SKU never received has no bulkStock
 * doc — neither is "low".
 */
export function isLowStock(sku: Pick<Sku, 'trackingMode'>, bulk: Pick<BulkStock, 'qtyOnHand' | 'reorderPoint'> | undefined): boolean {
  return sku.trackingMode === 'bulk' && bulk != null && bulk.qtyOnHand <= bulk.reorderPoint
}

export function filterProducts(
  skus: Sku[],
  filters: ProductFilters,
  bulkByCode: ReadonlyMap<string, Pick<BulkStock, 'qtyOnHand' | 'reorderPoint'>>,
  labelOf: (sku: Sku) => string,
): Sku[] {
  return skus.filter((sku) => {
    if (filters.kind !== 'all' && kindOf(sku) !== filters.kind) return false
    if (filters.group && groupKey(sku) !== filters.group) return false
    if (filters.model && sku.model !== filters.model) return false
    if (filters.tracking && sku.trackingMode !== filters.tracking) return false
    if (filters.status === 'active' && !sku.active) return false
    if (filters.status === 'inactive' && sku.active) return false
    if (filters.lowStock && !isLowStock(sku, bulkByCode.get(sku.skuCode))) return false
    return matchesQuery(sku, labelOf(sku), filters.query)
  })
}

/**
 * Bulk value at cost: qtyOnHand × avgLandedCost (the §22 cost doc). null
 * when the cost isn't known — never guessed as 0, which would read as
 * "worth nothing". A SKU with nothing on hand is worth exactly 0.
 */
export function bulkValueAtCost(qtyOnHand: number, avgLandedCost: Cents | undefined): Cents | null {
  if (qtyOnHand === 0) return 0 as Cents
  if (avgLandedCost == null) return null
  return (qtyOnHand * avgLandedCost) as Cents
}

/** Σ allocatedCost over the in-stock units only — reserved/sold units aren't on the shelf. null if any in-stock unit's cost is missing. */
export function serializedValueAtCost(
  units: { itemId: string; status: string }[],
  costByItemId: ReadonlyMap<string, Cents>,
): Cents | null {
  let total = 0
  for (const unit of units) {
    if (unit.status !== 'inStock') continue
    const cost = costByItemId.get(unit.itemId)
    if (cost == null) return null
    total += cost
  }
  return total as Cents
}

/** Days since a unit was created, floored; null without a timestamp. */
export function daysSince(createdAtMs: number | null, nowMs: number): number | null {
  if (createdAtMs == null) return null
  return Math.max(0, Math.floor((nowMs - createdAtMs) / 86_400_000))
}

/** Past 30 days warns, past 60 alarms (reference: Inventory age column). */
export function ageTone(days: number): 'ok' | 'warn' | 'bad' {
  if (days > 60) return 'bad'
  if (days > 30) return 'warn'
  return 'ok'
}

export interface ReceiveMovementLike {
  ref: string
  atMs: number
}

/** The newest `limit` receive rows, newest first (sorted client-side so the query needs no composite index). */
export function latestReceives<T extends ReceiveMovementLike>(rows: T[], limit = 5): T[] {
  return [...rows].sort((a, b) => b.atMs - a.atMs).slice(0, limit)
}

/** stockMovements.ref value addOpeningStock writes (docs/SCHEMA.md, opening stock). */
export const OPENING_STOCK_REF = 'opening'
