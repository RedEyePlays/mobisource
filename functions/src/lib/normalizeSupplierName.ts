/**
 * Normalizes a supplier name for uniqueness comparison — case and extra
 * whitespace don't make two suppliers distinct. Used as the doc ID of
 * `supplierNamesIndex/{normalizedName}` (docs/SCHEMA.md §3), so a lookup
 * and a write against that collection always agree on the same key.
 */
export function normalizeSupplierName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}
