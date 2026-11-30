import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore'
import { db } from '../firebase'
import { isValidSkuNumber } from './skuIdentifiers'
import type { Sku, StockItem } from '../types'

// A printed label's QR encodes exactly the string a scanner types: a
// harvested label's QR is the stockItem's itemId (its own Firestore doc
// ID); a bulk label's QR is the skuCode (also its own doc ID) — see
// print-service/src/zpl.ts and docs/SCHEMA.md §2. A manufacturer barcode
// (accessory only) and a typed SKU number (either kind) are the two other
// things the scan box accepts — docs/SCHEMA.md §1/§21. Checked in order:
// stockItem ID, skuCode, barcode, SKU number — a barcode is always 8+
// digits and a SKU number always 7 or fewer, so the two can never collide,
// but checking skuCode/barcode (both real identifiers) ahead of a parsed
// number keeps this order unambiguous either way.
export type ScanResolution =
  | { kind: 'item'; item: StockItem }
  | { kind: 'itemNotAvailable'; item: StockItem }
  | { kind: 'bulkSku'; sku: Sku }
  | { kind: 'serializedSku'; sku: Sku }
  | { kind: 'notFound' }

function resolutionForSku(sku: Sku): ScanResolution {
  return sku.trackingMode === 'bulk' ? { kind: 'bulkSku', sku } : { kind: 'serializedSku', sku }
}

async function findSkuByField(field: 'barcode' | 'skuNumber', value: string | number): Promise<Sku | null> {
  const snap = await getDocs(query(collection(db, 'skus'), where(field, '==', value), limit(1)))
  return snap.empty ? null : (snap.docs[0].data() as Sku)
}

export async function resolveScan(rawValue: string): Promise<ScanResolution> {
  const value = rawValue.trim()
  if (!value) return { kind: 'notFound' }

  const itemSnap = await getDoc(doc(db, 'stockItems', value))
  if (itemSnap.exists()) {
    const item = itemSnap.data() as StockItem
    return item.status === 'inStock' ? { kind: 'item', item } : { kind: 'itemNotAvailable', item }
  }

  const skuSnap = await getDoc(doc(db, 'skus', value))
  if (skuSnap.exists()) {
    return resolutionForSku(skuSnap.data() as Sku)
  }

  const byBarcode = await findSkuByField('barcode', value)
  if (byBarcode) return resolutionForSku(byBarcode)

  const asNumber = Number(value)
  if (isValidSkuNumber(asNumber)) {
    const byNumber = await findSkuByField('skuNumber', asNumber)
    if (byNumber) return resolutionForSku(byNumber)
  }

  return { kind: 'notFound' }
}

/** In-stock items for a serialized SKU picked via manual search (no specific item scanned yet). */
export async function findInStockItemsForSku(skuCode: string): Promise<StockItem[]> {
  const snap = await getDocs(
    query(collection(db, 'stockItems'), where('skuCode', '==', skuCode), where('status', '==', 'inStock')),
  )
  return snap.docs.map((d) => d.data() as StockItem)
}
