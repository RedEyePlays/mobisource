function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * LEGACY doc ID for `supplierSkuMap/{mapId}`, keyed by the free-text
 * supplier name a receipt carried before receipts picked from the Suppliers
 * list (docs/SCHEMA.md §7). Still used, read-only, as the fallback in
 * supplierSkuMapLookupIds below — existing mappings are never moved or
 * deleted, only copied to the supplierId key the first time they're used.
 */
export function supplierSkuMapId(supplier: string, supplierSku: string): string {
  const supplierSlug = slug(supplier)
  const supplierSkuSlug = slug(supplierSku)
  if (!supplierSlug || !supplierSkuSlug) {
    throw new Error('supplier and supplierSku must both contain at least one alphanumeric character.')
  }
  return `${supplierSlug}__${supplierSkuSlug}`
}

/**
 * Doc ID for a mapping keyed by `suppliers/{supplierId}` — every mapping
 * written from now on. The `sid_` prefix keeps this namespace disjoint from
 * the legacy one: a legacy supplier slug never contains `_`. supplierId is
 * kept verbatim (Firestore auto-IDs are case-sensitive alphanumerics).
 */
export function supplierSkuMapIdForSupplier(supplierId: string, supplierSku: string): string {
  if (!/^[A-Za-z0-9]+$/.test(supplierId)) {
    throw new Error('supplierId must be alphanumeric.')
  }
  const supplierSkuSlug = slug(supplierSku)
  if (!supplierSkuSlug) {
    throw new Error('supplierSku must contain at least one alphanumeric character.')
  }
  return `sid_${supplierId}__${supplierSkuSlug}`
}

/**
 * The order a supplier part number is looked up in: the supplierId key
 * first, then the legacy key for that supplier's current name. `legacy` is
 * null when the name has no alphanumerics to slug. receiveBulkShipment and
 * the receive form both use this order.
 */
export function supplierSkuMapLookupIds(
  supplierId: string,
  supplierName: string,
  supplierSku: string,
): { current: string; legacy: string | null } {
  const current = supplierSkuMapIdForSupplier(supplierId, supplierSku)
  let legacy: string | null = null
  try {
    legacy = supplierSkuMapId(supplierName, supplierSku)
  } catch {
    legacy = null
  }
  return { current, legacy }
}
