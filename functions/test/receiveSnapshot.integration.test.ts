/**
 * The whole risk of receipts gaining a currency (docs/SCHEMA.md §7) is the
 * landed-cost path every bulk sale's cost comes from. This test runs the
 * FROZEN pre-change code (test/legacy/*.legacy.ts) and the live code on the
 * same fixtures — the inputs of the existing receiveBulkShipment /
 * applyReceiptShipping integration tests, in their original USD-only shape —
 * and requires byte-identical bulkStock, bulkStockCosts, ledger rows and
 * bulkReceipts CAD figures.
 *
 * It also replays old receipts (written by the frozen code, so no currency
 * field and `unitCostUSD` lines) through the live applyReceiptShipping.
 */
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { beforeAll, describe, expect, it } from 'vitest'
import { receiveBulkShipment } from '../src/lib/receiveBulkShipment.js'
import { applyReceiptShipping } from '../src/lib/applyReceiptShipping.js'
import { receiptLineOriginalCost, receiptLineUnitCostCAD } from '../src/lib/receiptCurrency.js'
import { receiveBulkShipment as legacyReceive } from './legacy/receiveBulkShipment.legacy.js'
import { applyReceiptShipping as legacyApply } from './legacy/applyReceiptShipping.legacy.js'

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run this via `npm run test:integration`.')
}

let db: Firestore

beforeAll(() => {
  const app = initializeApp({ projectId: 'demo-mobisource' })
  db = getFirestore(app)
})

async function clearDb() {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
  await fetch(`http://${host}:${port}/emulator/v1/projects/demo-mobisource/databases/(default)/documents`, {
    method: 'DELETE',
  })
}

const SCRN = 'MS-SCRN-IP14P-N-AFT'
const BATT = 'MS-BATT-IP14P-N-AFT'
const CABLE = 'MS-ACC-CABL-NEXOM-USBC1M'

// ---------------------------------------------------------------------------
// Fixtures, in the legacy (USD-only, free-text supplier) input shape.
// ---------------------------------------------------------------------------

interface LegacyLine {
  supplierSku: string
  skuCode: string
  qty: number
  unitCostUSD: number
  shippingOverride?: { currency: 'CAD' | 'USD'; amount: number } | null
}
interface LegacyReceive {
  supplier: string
  invoiceRef: string
  fxRate: number
  shipping: { currency: 'CAD' | 'USD'; total: number } | null
  lines: LegacyLine[]
  hstPaidCAD?: number
}
type Step =
  | { kind: 'receive'; input: LegacyReceive }
  | { kind: 'apply'; receipt: number; shipping: { currency: 'CAD' | 'USD'; total: number }; lineOverrides?: { skuCode: string; currency: 'CAD' | 'USD'; amount: number }[] }
  /** A sale, as far as receiving can see one: bulkStock.qtyOnHand drops. */
  | { kind: 'sell'; skuCode: string; qty: number }

interface Fixture {
  name: string
  seedStock?: { skuCode: string; qtyOnHand: number; avgLandedCost: number; reorderPoint: number }[]
  steps: Step[]
}

const FIXTURES: Fixture[] = [
  {
    name: 'INV-1001 shipping included in USD, two lines',
    steps: [{ kind: 'receive', input: {
      supplier: 'Acme Parts', invoiceRef: 'INV-1001', fxRate: 1.35, shipping: { currency: 'USD', total: 10000 },
      lines: [
        { supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 10, unitCostUSD: 5000 },
        { supplierSku: 'AC-BATT-1', skuCode: BATT, qty: 5, unitCostUSD: 2000 },
      ],
    } }],
  },
  {
    name: 'INV-1002 blends into existing stock',
    seedStock: [{ skuCode: SCRN, qtyOnHand: 10, avgLandedCost: 6000, reorderPoint: 5 }],
    steps: [{ kind: 'receive', input: {
      supplier: 'Acme Parts', invoiceRef: 'INV-1002', fxRate: 1.0, shipping: null,
      lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 10, unitCostUSD: 8000 }],
    } }],
  },
  {
    name: 'INV-1003 pending shipping',
    steps: [{ kind: 'receive', input: {
      supplier: 'Acme Parts', invoiceRef: 'INV-1003', fxRate: 1.4, shipping: null,
      lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 4, unitCostUSD: 5000 }],
    } }],
  },
  {
    name: 'INV-1004 oversized override in CAD',
    steps: [{ kind: 'receive', input: {
      supplier: 'Acme Parts', invoiceRef: 'INV-1004', fxRate: 1.0, shipping: { currency: 'CAD', total: 2000 },
      lines: [
        { supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 10, unitCostUSD: 5000 },
        { supplierSku: 'AC-BATT-1', skuCode: BATT, qty: 2, unitCostUSD: 2000, shippingOverride: { currency: 'CAD', amount: 500 } },
      ],
    } }],
  },
  {
    name: 'USD override and USD shipping at an awkward rate (rounding)',
    steps: [{ kind: 'receive', input: {
      supplier: 'Acme Parts', invoiceRef: 'INV-ROUND', fxRate: 1.3725, shipping: { currency: 'USD', total: 1001 },
      lines: [
        { supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 7, unitCostUSD: 3333 },
        { supplierSku: 'AC-BATT-1', skuCode: BATT, qty: 3, unitCostUSD: 999, shippingOverride: { currency: 'USD', amount: 77 } },
        { supplierSku: 'NX-CABL-1', skuCode: CABLE, qty: 1, unitCostUSD: 1 },
      ],
    } }],
  },
  {
    name: 'INV-1009 records hstPaidCAD',
    steps: [{ kind: 'receive', input: {
      supplier: 'Domestic Supplier', invoiceRef: 'INV-1009', fxRate: 1.0, shipping: null,
      lines: [{ supplierSku: 'DS-SCRN-1', skuCode: SCRN, qty: 10, unitCostUSD: 5000 }], hstPaidCAD: 6500,
    } }],
  },
  {
    name: 'INV-2001 accessory at 1.35',
    steps: [{ kind: 'receive', input: {
      supplier: 'NEXOM Direct', invoiceRef: 'INV-2001', fxRate: 1.35, shipping: null,
      lines: [{ supplierSku: 'NX-CABL-1', skuCode: CABLE, qty: 50, unitCostUSD: 300 }],
    } }],
  },
  {
    name: 'pending → partly sold → late CAD shipping (discrepancy)',
    steps: [
      { kind: 'receive', input: {
        supplier: 'Acme Parts', invoiceRef: 'INV-2002', fxRate: 1.0, shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 10, unitCostUSD: 5000 }],
      } },
      { kind: 'sell', skuCode: SCRN, qty: 6 },
      { kind: 'apply', receipt: 0, shipping: { currency: 'CAD', total: 1000 } },
    ],
  },
  {
    name: 'pending at 1.5 → late USD shipping with a USD override, between two receipts',
    steps: [
      { kind: 'receive', input: {
        supplier: 'Acme Parts', invoiceRef: 'INV-2004', fxRate: 1.5, shipping: null,
        lines: [
          { supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 5, unitCostUSD: 5000 },
          { supplierSku: 'AC-BATT-1', skuCode: BATT, qty: 4, unitCostUSD: 1500 },
        ],
      } },
      { kind: 'receive', input: {
        supplier: 'Acme Parts', invoiceRef: 'INV-2005', fxRate: 1.42, shipping: { currency: 'USD', total: 2500 },
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN, qty: 3, unitCostUSD: 5200 }],
      } },
      { kind: 'sell', skuCode: SCRN, qty: 2 },
      { kind: 'apply', receipt: 0, shipping: { currency: 'USD', total: 1000 }, lineOverrides: [{ skuCode: BATT, currency: 'USD', amount: 60 }] },
    ],
  },
]

const SUPPLIER_IDS: Record<string, string> = { 'Acme Parts': 'acme', 'Domestic Supplier': 'domestic', 'NEXOM Direct': 'nexom' }

/** The same receipt, in the new input shape: supplier from the list, currency USD, unitCostOriginal. */
function toCurrentInput(input: LegacyReceive) {
  return {
    supplierId: SUPPLIER_IDS[input.supplier],
    invoiceRef: input.invoiceRef,
    currency: 'USD',
    fxRate: input.fxRate,
    shipping: input.shipping,
    hstPaidCAD: input.hstPaidCAD,
    lines: input.lines.map(({ unitCostUSD, ...rest }) => ({ ...rest, unitCostOriginal: unitCostUSD })),
  }
}

async function seed(fixture: Fixture) {
  for (const [skuCode, partType] of [[SCRN, 'SCRN'], [BATT, 'BATT']] as const) {
    await db.collection('skus').doc(skuCode).set({
      skuCode, partType, model: 'IP14P', grade: 'N', source: 'AFT', trackingMode: 'bulk', expectedResale: 9000,
      listPriceRetail: 12000, listPriceTier1: 11000, listPriceTier2: 10500, listPriceTier3: 9500, active: true,
    })
  }
  await db.collection('skus').doc(CABLE).set({
    skuCode: CABLE, kind: 'accessory', skuNumber: 10001, brand: 'NEXOM', displayName: 'USB-C cable, 1m', category: 'CABL',
    variant: 'USBC1M', barcode: null, trackingMode: 'bulk', listPriceRetail: 1500, listPriceTier1: 1400,
    listPriceTier2: 1300, listPriceTier3: 1200, active: true, quickAdd: false,
  })
  for (const [name, id] of Object.entries(SUPPLIER_IDS)) {
    await db.collection('suppliers').doc(id).set({ supplierId: id, name, country: 'CN', contact: {}, notes: '', active: true })
  }
  for (const s of fixture.seedStock ?? []) {
    await db.collection('bulkStock').doc(s.skuCode).set({
      skuCode: s.skuCode, qtyOnHand: s.qtyOnHand, lastReceivedAt: new Date('2026-08-01'), reorderPoint: s.reorderPoint,
    })
    await db.collection('bulkStockCosts').doc(s.skuCode).set({ avgLandedCost: s.avgLandedCost })
  }
}

type Impl = 'legacy' | 'current' | 'legacy-receive+current-apply'

async function run(fixture: Fixture, impl: Impl): Promise<string[]> {
  const receiptIds: string[] = []
  for (const step of fixture.steps) {
    if (step.kind === 'receive') {
      const { receiptId } =
        impl === 'current'
          ? await receiveBulkShipment(db, toCurrentInput(step.input))
          : await legacyReceive(db, step.input)
      receiptIds.push(receiptId)
    } else if (step.kind === 'sell') {
      const ref = db.collection('bulkStock').doc(step.skuCode)
      const qty = (await ref.get()).data()!.qtyOnHand as number
      await ref.update({ qtyOnHand: qty - step.qty })
    } else {
      const input = { receiptId: receiptIds[step.receipt], shipping: step.shipping, lineOverrides: step.lineOverrides }
      if (impl === 'legacy') await legacyApply(db, input)
      else await applyReceiptShipping(db, input)
    }
  }
  return receiptIds
}

const RECEIPT_CAD_FIELDS = [
  'invoiceRef', 'supplier', 'fxRate', 'shippingStatus', 'shippingCurrency', 'shippingTotal', 'shippingTotalCAD',
  'totalDiscrepancyCAD', 'hstPaidCAD',
] as const
const LINE_CAD_FIELDS = [
  'skuCode', 'supplierSku', 'qty', 'unitCostCAD', 'shippingOverrideCurrency', 'shippingOverrideAmount',
  'shippingOverrideAmountCAD', 'shippingAllocatedCAD', 'landedCostCAD', 'unitsCorrected', 'discrepancyCAD',
] as const

function pick<T extends Record<string, unknown>>(obj: T, keys: readonly string[]) {
  return Object.fromEntries(keys.map((k) => [k, obj[k] === undefined ? '<absent>' : obj[k]]))
}

/** Everything receiving writes, minus generated IDs and server timestamps, in a stable order. */
async function capture(receiptIds: string[]) {
  const refName = (id: string) => `receipt#${receiptIds.indexOf(id)}`
  const bulkStock = (await db.collection('bulkStock').orderBy('skuCode').get()).docs.map((d) => {
    const { lastReceivedAt: _ignored, ...rest } = d.data()
    return rest
  })
  const bulkStockCosts = (await db.collection('bulkStockCosts').get()).docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const ledger = (await db.collection('stockMovements').get()).docs
    .map((d) => {
      const { movementId: _id, at: _at, ref, ...rest } = d.data()
      return { ...rest, ref: refName(ref) }
    })
    .sort((a, b) => (a.ref + a.skuCode).localeCompare(b.ref + b.skuCode))
  const receipts = await Promise.all(
    receiptIds.map(async (id) => {
      const r = (await db.collection('bulkReceipts').doc(id).get()).data()!
      return { ...pick(r, RECEIPT_CAD_FIELDS), lines: r.lines.map((l: Record<string, unknown>) => pick(l, LINE_CAD_FIELDS)) }
    }),
  )
  return { bulkStock, bulkStockCosts, ledger, receipts }
}

async function rawReceipts(receiptIds: string[]) {
  return Promise.all(receiptIds.map(async (id) => (await db.collection('bulkReceipts').doc(id).get()).data()!))
}

describe('USD receipts: the new code is byte-identical to the pre-change code', () => {
  for (const fixture of FIXTURES) {
    it(fixture.name, async () => {
      await clearDb()
      await seed(fixture)
      const legacyIds = await run(fixture, 'legacy')
      const legacy = await capture(legacyIds)
      const legacyRaw = await rawReceipts(legacyIds)

      await clearDb()
      await seed(fixture)
      const currentIds = await run(fixture, 'current')
      const current = await capture(currentIds)
      const currentRaw = await rawReceipts(currentIds)

      // Byte-identical, not just deep-equal.
      expect(JSON.stringify(current)).toBe(JSON.stringify(legacy))

      // The original amounts survive under their generic name, and both
      // shapes read back to the same thing through the one reader.
      currentRaw.forEach((receipt, r) => {
        expect(receipt.currency).toBe('USD')
        receipt.lines.forEach((line: Record<string, number>, i: number) => {
          const legacyLine = legacyRaw[r].lines[i]
          expect(line).not.toHaveProperty('unitCostUSD')
          expect(receiptLineOriginalCost(receipt, line)).toEqual(receiptLineOriginalCost(legacyRaw[r], legacyLine))
          expect(receiptLineUnitCostCAD(receipt, line)).toBe(line.unitCostCAD)
          expect(receiptLineUnitCostCAD(legacyRaw[r], legacyLine)).toBe(legacyLine.unitCostCAD)
        })
      })
      await clearDb()
    })
  }
})

describe('old receipts (no currency field) still apply late shipping correctly', () => {
  for (const fixture of FIXTURES.filter((f) => f.steps.some((s) => s.kind === 'apply'))) {
    it(fixture.name, async () => {
      await clearDb()
      await seed(fixture)
      const legacyIds = await run(fixture, 'legacy')
      const legacy = await capture(legacyIds)

      await clearDb()
      await seed(fixture)
      // Receipts written by the pre-change code, shipping applied by today's.
      const mixedIds = await run(fixture, 'legacy-receive+current-apply')
      const mixed = await capture(mixedIds)
      const raw = await rawReceipts(mixedIds)
      expect(raw[0]).not.toHaveProperty('currency')
      expect(raw[0].lines[0]).toHaveProperty('unitCostUSD')

      expect(JSON.stringify(mixed)).toBe(JSON.stringify(legacy))
      await clearDb()
    })
  }
})
