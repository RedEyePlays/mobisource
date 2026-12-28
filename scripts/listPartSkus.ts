// READ-ONLY report of every part SKU, for deciding what to do about codes
// written before GRADE absorbed the old SOURCE segment (docs/SCHEMA.md §1).
// Part codes used to be MS-{PART}-{MODEL}-{GRADE}-{SOURCE}; new ones are
// MS-{PART}-{MODEL}-{GRADE}. Old codes keep working — this changes nothing.
// It only lists each part SKU with its code, `active`, and whether anything
// references it, so migrating (or not) can be decided separately: grade is
// an identity field, so a new code means a new doc ID and every reference
// moving with it.
//
// It never writes. Every call below is a get(), a count() or a stream read.
//
// What "part" means: kind == 'part', or no kind at all — a SKU written
// before `kind` existed is read as a part everywhere (§21), so leaving
// those out would undercount.
//
// What is checked per SKU:
//   stockItems   count of stockItems with this skuCode (any status)
//   bulkStock    whether bulkStock/{skuCode} exists, and its qtyOnHand
//   salesOrders  whether any salesOrders line names this skuCode (lines
//                are an array of objects, which Firestore can't query by
//                field, so every order is read once — `lines` only)
//
// Emulator (default, safe):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/listPartSkus.ts
//
// Production, with real read-only credentials (Cloud Datastore Viewer is
// enough):
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     npx tsx scripts/listPartSkus.ts --production [--json]

import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

const isProduction = process.argv.includes('--production')
const asJson = process.argv.includes('--json')

if (!isProduction && !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error(
    'FIRESTORE_EMULATOR_HOST is not set — refusing to run. Point it at the emulator, or pass ' +
      '--production with real credentials to report on the live project (read-only).',
  )
  process.exit(1)
}
if (isProduction && process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('FIRESTORE_EMULATOR_HOST is set but --production was passed — unset it to read the real project.')
  process.exit(1)
}

interface Row {
  skuCode: string
  segments: number
  active: boolean
  grade: string
  /** The retired `source` field, if this doc still has one. Left in place on purpose. */
  legacySource: string | null
  stockItems: number
  bulkStock: number | null
  salesOrderLines: number
}

async function main() {
  const app = initializeApp(isProduction ? {} : { projectId: 'demo-mobisource' })
  const db = getFirestore(app)

  const skuSnap = await db.collection('skus').get()
  const parts = skuSnap.docs
    .map((d) => d.data() as Record<string, unknown>)
    .filter((sku) => ((sku.kind as string | undefined) ?? 'part') === 'part')
    .sort((a, b) => String(a.skuCode).localeCompare(String(b.skuCode)))

  // One pass over salesOrders, lines only.
  const salesLinesBySku = new Map<string, number>()
  const orders = await db.collection('salesOrders').select('lines').get()
  for (const order of orders.docs) {
    const lines = (order.get('lines') as { skuCode?: string }[] | undefined) ?? []
    for (const line of lines) {
      if (line.skuCode) salesLinesBySku.set(line.skuCode, (salesLinesBySku.get(line.skuCode) ?? 0) + 1)
    }
  }

  const rows: Row[] = []
  for (const sku of parts) {
    const skuCode = String(sku.skuCode)
    const [itemCount, bulk] = await Promise.all([
      db.collection('stockItems').where('skuCode', '==', skuCode).count().get(),
      db.collection('bulkStock').doc(skuCode).get(),
    ])
    rows.push({
      skuCode,
      segments: skuCode.split('-').length,
      active: sku.active === true,
      grade: String(sku.grade ?? ''),
      legacySource: typeof sku.source === 'string' ? sku.source : null,
      stockItems: itemCount.data().count,
      bulkStock: bulk.exists ? ((bulk.get('qtyOnHand') as number | undefined) ?? 0) : null,
      salesOrderLines: salesLinesBySku.get(skuCode) ?? 0,
    })
  }

  if (asJson) {
    console.log(JSON.stringify({ count: rows.length, rows }, null, 2))
    return
  }

  const referenced = rows.filter((r) => r.stockItems > 0 || r.bulkStock != null || r.salesOrderLines > 0)
  console.log(`${rows.length} part SKU${rows.length === 1 ? '' : 's'} (${orders.size} sales orders scanned)`)
  console.log(
    `  ${rows.filter((r) => r.segments === 5).length} five-segment (old) · ${rows.filter((r) => r.segments === 4).length} four-segment (new)`,
  )
  console.log(`  ${referenced.length} referenced by stockItems, bulkStock or salesOrders lines`)
  console.log('')
  console.table(
    rows.map((r) => ({
      skuCode: r.skuCode,
      active: r.active,
      grade: r.grade,
      source: r.legacySource ?? '',
      stockItems: r.stockItems,
      bulkStock: r.bulkStock ?? '—',
      salesLines: r.salesOrderLines,
    })),
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
