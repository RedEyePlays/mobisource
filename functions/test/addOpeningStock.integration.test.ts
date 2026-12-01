import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addOpeningStock } from '../src/lib/addOpeningStock.js'
import { receiveBulkShipment } from '../src/lib/receiveBulkShipment.js'
import { createOrder } from '../src/lib/createOrder.js'
import { confirmOrder } from '../src/lib/confirmOrder.js'
import { adjustmentsReport, hstRemittanceReport } from '../../src/reports/aggregations'
import type { AdjustmentMovementInput } from '../../src/reports/aggregations'

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run this via `npm run test:integration`.')
}

let db: Firestore

beforeAll(() => {
  const app = initializeApp({ projectId: 'demo-mobisource' })
  db = getFirestore(app)
})

beforeEach(async () => {
  await db.collection('config').doc('tax').set({ rates: [{ effectiveFrom: new Date('2010-07-01'), rateBps: 1300 }] })
  await db.collection('suppliers').doc('nexom').set({
    supplierId: 'nexom', name: 'NEXOM Canada', country: 'CA', contact: {}, notes: '', active: true,
  })
  await db.collection('buyers').doc('walkin').set({
    buyerId: 'walkin', name: 'Walk-in', type: 'retail', tier: 'standard', terms: 'prepay', contact: {},
  })
})

afterEach(async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
  await fetch(`http://${host}:${port}/emulator/v1/projects/demo-mobisource/databases/(default)/documents`, {
    method: 'DELETE',
  })
})

const CABLE = 'MS-ACC-CABL-NEXOM-USBC1M'
const GLASS = 'MS-ACC-GLAS-SPIGEN-IP14P'
const SCREEN = 'MS-SCRN-IP14P-A-PULL'

async function seedBulkSku(skuCode: string, overrides: Record<string, unknown> = {}) {
  await db.collection('skus').doc(skuCode).set({
    skuCode, kind: 'accessory', skuNumber: 10031, brand: 'NEXOM', displayName: 'USB-C cable 1m', category: 'CABL',
    variant: 'USBC1M', barcode: null, trackingMode: 'bulk', listPriceRetail: 1695, listPriceTier1: 1500,
    listPriceTier2: 1400, listPriceTier3: 1300, active: true, quickAdd: true,
    ...overrides,
  })
}

async function seedSerializedSku(skuCode: string) {
  await db.collection('skus').doc(skuCode).set({
    skuCode, partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL', trackingMode: 'serialized',
    expectedResale: 20000, listPriceRetail: 28600, listPriceTier1: 26000, listPriceTier2: 25000,
    listPriceTier3: 24000, active: true,
  })
}

async function seedStock(skuCode: string, qtyOnHand: number, avgLandedCost: number, reorderPoint = 0) {
  await db.collection('bulkStock').doc(skuCode).set({
    skuCode, qtyOnHand, lastReceivedAt: new Date('2026-08-01'), reorderPoint,
  })
  await db.collection('bulkStockCosts').doc(skuCode).set({ avgLandedCost })
}

async function countDocs(collection: string) {
  return (await db.collection(collection).get()).size
}

async function ledgerQty(skuCode: string): Promise<number> {
  const rows = (await db.collection('stockMovements').where('skuCode', '==', skuCode).get()).docs
  return rows.reduce((sum, d) => sum + (d.data().qty as number), 0)
}

describe('addOpeningStock', () => {
  it('50 cables at $4.20 onto 20 at $5.00: qty +50, the average blends, one opening ledger row', async () => {
    await seedBulkSku(CABLE)
    await seedStock(CABLE, 20, 500, 10)

    const result = await addOpeningStock(db, {
      lines: [{ skuCode: CABLE, qty: 50, unitCostCAD: 420 }],
      note: 'counted Dec 1',
    })
    expect(result).toEqual({ lines: [{ skuCode: CABLE, qty: 50 }] })

    const stock = (await db.collection('bulkStock').doc(CABLE).get()).data()!
    expect(stock.qtyOnHand).toBe(70)
    expect(stock.reorderPoint).toBe(10) // untouched
    expect(stock.lastReceivedAt.toDate()).toEqual(new Date('2026-08-01')) // nothing was received
    // (20 × 500 + 50 × 420) / 70 = 442.857… → 443, the same blend receiving uses
    expect((await db.collection('bulkStockCosts').doc(CABLE).get()).data()).toEqual({ avgLandedCost: 443 })

    const rows = (await db.collection('stockMovements').get()).docs.map((d) => d.data())
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      type: 'receive', skuCode: CABLE, itemId: '', qty: 50, unitCost: 420, ref: 'opening', note: 'counted Dec 1',
      brand: 'mobisource',
    })
  })

  it('starts a SKU with no stock yet at the entered cost', async () => {
    await seedBulkSku(CABLE)
    await addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 50, unitCostCAD: 420 }] })
    expect((await db.collection('bulkStock').doc(CABLE).get()).data()).toMatchObject({ qtyOnHand: 50, reorderPoint: 0 })
    expect((await db.collection('bulkStockCosts').doc(CABLE).get()).data()).toEqual({ avgLandedCost: 420 })
    expect((await db.collection('stockMovements').get()).docs[0].data().note).toBe('')
  })

  it('takes several SKUs in one transaction, one ledger row each', async () => {
    await seedBulkSku(CABLE)
    await seedBulkSku(GLASS, { skuNumber: 10039, brand: 'Spigen', category: 'GLAS', variant: 'IP14P' })
    await addOpeningStock(db, {
      lines: [
        { skuCode: CABLE, qty: 50, unitCostCAD: 420 },
        { skuCode: GLASS, qty: 12, unitCostCAD: 180 },
      ],
      note: 'counted Dec 1',
    })
    expect(await countDocs('stockMovements')).toBe(2)
    expect((await db.collection('bulkStock').doc(GLASS).get()).data()!.qtyOnHand).toBe(12)
  })

  it('needs explicit confirmation for a $0 line, and writes nothing without it', async () => {
    await seedBulkSku(CABLE)
    await seedBulkSku(GLASS, { skuNumber: 10039 })
    const lines = [
      { skuCode: CABLE, qty: 5, unitCostCAD: 420 },
      { skuCode: GLASS, qty: 5, unitCostCAD: 0 },
    ]
    await expect(addOpeningStock(db, { lines })).rejects.toThrow(/\$0 cost — confirm it/)
    await expect(addOpeningStock(db, { lines, confirmZeroCost: 'yes' })).rejects.toThrow(/\$0 cost/)
    expect(await countDocs('bulkStock')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)

    await addOpeningStock(db, { lines, confirmZeroCost: true })
    expect((await db.collection('bulkStockCosts').doc(GLASS).get()).data()).toEqual({ avgLandedCost: 0 })
  })

  it('requires a cost on every line', async () => {
    await seedBulkSku(CABLE)
    await expect(addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 5 }] })).rejects.toThrow(/needs a unit cost/)
    await expect(addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 5, unitCostCAD: -1 }] })).rejects.toThrow(
      /non-negative integer/,
    )
    await expect(addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 5, unitCostCAD: 4.2 }] })).rejects.toThrow(
      /non-negative integer/,
    )
  })

  it('refuses a serialized SKU — opening stock is bulk only', async () => {
    await seedSerializedSku(SCREEN)
    await expect(addOpeningStock(db, { lines: [{ skuCode: SCREEN, qty: 1, unitCostCAD: 9000 }] })).rejects.toThrow(
      /bulk SKUs only/,
    )
    expect(await countDocs('bulkStock')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('refuses unknown or inactive SKUs, duplicates, bad quantities and long notes', async () => {
    await seedBulkSku(CABLE)
    await seedBulkSku(GLASS, { active: false })
    await expect(addOpeningStock(db, { lines: [] })).rejects.toThrow(/non-empty/)
    await expect(addOpeningStock(db, { lines: [{ skuCode: 'NOPE', qty: 1, unitCostCAD: 1 }] })).rejects.toThrow(
      /not found/,
    )
    await expect(addOpeningStock(db, { lines: [{ skuCode: GLASS, qty: 1, unitCostCAD: 1 }] })).rejects.toThrow(
      /not an active SKU/,
    )
    await expect(
      addOpeningStock(db, {
        lines: [
          { skuCode: CABLE, qty: 1, unitCostCAD: 1 },
          { skuCode: CABLE, qty: 2, unitCostCAD: 1 },
        ],
      }),
    ).rejects.toThrow(/Duplicate skuCode/)
    await expect(addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 0, unitCostCAD: 1 }] })).rejects.toThrow(
      /positive integer/,
    )
    await expect(
      addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 1, unitCostCAD: 1 }], note: 'x'.repeat(201) }),
    ).rejects.toThrow(/at most 200/)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('writes no receipt, supplier, part-number mapping or HST', async () => {
    await seedBulkSku(CABLE)
    await addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 50, unitCostCAD: 420 }] })
    expect(await countDocs('bulkReceipts')).toBe(0)
    expect(await countDocs('supplierSkuMap')).toBe(0)
    expect(await countDocs('expenses')).toBe(0)
    expect(await countDocs('suppliers')).toBe(1) // only the one seeded above
  })
})

describe('opening stock alongside receipts and sales', () => {
  it('keeps ledger Σqty == bulkStock.qtyOnHand through receipts, opening stock and sales', async () => {
    await seedBulkSku(CABLE)

    await addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 20, unitCostCAD: 500 }], note: 'counted Nov 30' })
    await receiveBulkShipment(db, {
      supplierId: 'nexom',
      invoiceRef: 'NX-881',
      currency: 'CAD',
      shipping: { currency: 'CAD', total: 1000 },
      hstPaidCAD: 650,
      lines: [{ supplierSku: 'NX-C1', skuCode: CABLE, qty: 50, unitCostOriginal: 380 }],
    })
    const { orderId } = await createOrder(db, { buyerId: 'walkin', bulkLines: [{ skuCode: CABLE, qty: 7 }] })
    await confirmOrder(db, { orderId })
    await addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 50, unitCostCAD: 420 }], note: 'back room box' })
    const second = await createOrder(db, { buyerId: 'walkin', bulkLines: [{ skuCode: CABLE, qty: 3 }] })
    await confirmOrder(db, { orderId: second.orderId })

    const stock = (await db.collection('bulkStock').doc(CABLE).get()).data()!
    expect(stock.qtyOnHand).toBe(20 + 50 - 7 + 50 - 3)
    expect(await ledgerQty(CABLE)).toBe(stock.qtyOnHand)

    // Average: 20 @ 500, then 50 @ 400 landed (380 + 1000/50) → (10000 + 20000)/70 = 428.57 → 429.
    // Sales leave the average alone (63 @ 429), then 50 @ 420 → (63×429 + 50×420)/113 = 425.03 → 425.
    expect((await db.collection('bulkStockCosts').doc(CABLE).get()).data()).toEqual({ avgLandedCost: 425 })
  })

  it("never shows 'opening' rows in the HST input-credit report or the adjustments report", async () => {
    await seedBulkSku(CABLE)
    await addOpeningStock(db, { lines: [{ skuCode: CABLE, qty: 50, unitCostCAD: 420 }] })
    await receiveBulkShipment(db, {
      supplierId: 'nexom',
      invoiceRef: 'NX-882',
      currency: 'CAD',
      shipping: null,
      hstPaidCAD: 650,
      lines: [{ supplierSku: 'NX-C1', skuCode: CABLE, qty: 10, unitCostOriginal: 380 }],
    })

    // Exactly what HstRemittanceReport.tsx feeds the aggregation: bulkReceipts + expenses.
    const receipts = (await db.collection('bulkReceipts').get()).docs.map((d) => d.data())
    const expenses = (await db.collection('expenses').get()).docs.map((d) => d.data())
    const report = hstRemittanceReport(
      [],
      [
        ...receipts.map((r) => ({ at: r.receivedAt, hstPaidCAD: r.hstPaidCAD })),
        ...expenses.map((e) => ({ at: e.date, hstPaidCAD: e.hstPaidCAD })),
      ],
    )
    expect(report.byMonth.reduce((s, r) => s + r.hstPaid, 0)).toBe(650) // the receipt's HST only
    expect(receipts.map((r) => r.supplierId)).toEqual(['nexom'])

    // Exactly what AdjustmentsReport.tsx feeds its aggregation: only 'adjust' rows.
    const movements = (await db.collection('stockMovements').get()).docs.map(
      (d) => d.data() as AdjustmentMovementInput & { type: string; ref: string },
    )
    expect(movements.filter((m) => m.ref === 'opening')).toHaveLength(1)
    expect(adjustmentsReport(movements.filter((m) => m.type === 'adjust'))).toEqual([])
  })
})
