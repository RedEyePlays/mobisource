// Duplicated from functions/src/lib/supplierSkuMapId.ts — same reasoning as
// src/types.ts (the frontend and functions bundles deploy independently).
// Must stay byte-for-byte identical in behaviour, or the client's
// auto-resolve lookup would read a different doc than the callable writes;
// supplierSkuMapIdParity.test.ts checks the two against each other.

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** LEGACY key: free-text supplier name + supplier part number. Read-only fallback now. */
export function supplierSkuMapId(supplier: string, supplierSku: string): string {
  const supplierSlug = slug(supplier)
  const supplierSkuSlug = slug(supplierSku)
  if (!supplierSlug || !supplierSkuSlug) {
    throw new Error('supplier and supplierSku must both contain at least one alphanumeric character.')
  }
  return `${supplierSlug}__${supplierSkuSlug}`
}

/** Key for a mapping under `suppliers/{supplierId}` — every mapping written from now on. */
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

/** Lookup order: supplierId key first, then the legacy key for the supplier's current name. */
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
