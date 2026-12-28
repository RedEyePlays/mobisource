import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { intakeDonor } from '../src/lib/intakeDonor.js'
import { teardownDonor } from '../src/lib/teardownDonor.js'
import { receivePhoneBatch } from '../src/lib/receivePhoneBatch.js'
import { receiveBulkShipment } from '../src/lib/receiveBulkShipment.js'
import { createOrder } from '../src/lib/createOrder.js'
import { confirmOrder } from '../src/lib/confirmOrder.js'

// docs/SCHEMA.md §22's own required test: "A test that fails if any public
// doc (stockItems, bulkStock, salesOrders, donors, teardowns, phoneBatches)
// contains a cost field after a write, for every callable that writes
// one." One assertion per collection, run against the real writer
// callable (not a hand-built fixture) so a future regression that puts a
// cost field back on a public doc fails here immediately.

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run this via `npm run test:integration`.')
}

let db: Firestore

beforeAll(() => {
  const app = initializeApp({ projectId: 'demo-mobisource' })
  db = getFirestore(app)
})

async function seedSupplier(supplierId: string, name: string, active = true) {
  await db.collection('suppliers').doc(supplierId).set({
    supplierId, name, country: 'CN', contact: {}, notes: '', active,
  })
}

beforeEach(async () => {
  await seedSupplier('acme', 'Acme Parts')
})

afterEach(async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
  await fetch(
    `http://${host}:${port}/emulator/v1/projects/demo-mobisource/databases/(default)/documents`,
    { method: 'DELETE' },
  )
})

const DONOR_COST_FIELDS = ['purchaseCost', 'purchaseCurrency', 'fxRateUsed', 'resoldPrice', 'resoldDate']
const STOCK_ITEM_COST_FIELDS = ['allocatedCost']
const BULK_STOCK_COST_FIELDS = ['avgLandedCost']
const TEARDOWN_COST_FIELDS = ['donorCost', 'allocations', 'costCheck']
const PHONE_BATCH_COST_FIELDS = ['fxRate', 'totalPaid', 'totalCAD']

function assertNoFields(doc: Record<string, unknown>, fields: string[], label: string) {
  for (const field of fields) {
    if (field in doc) {
      throw new Error(`${label} still has cost field '${field}' after write: ${JSON.stringify(doc)}`)
    }
  }
}

const SCRN = 'MS-SCRN-IP14P-A-PULL'
const BATT = 'MS-BATT-IP14P-N-AFT'

describe('no cost field ever lands on a public doc', () => {
  it('intakeDonor: donors/{id} has none of the donor cost fields', async () => {
    const { donorId } = await intakeDonor(db, {
      model: 'IP14P',
      imei: '',
      imeiBlankReason: 'not recorded',
      purchaseCost: 40000,
      purchaseCurrency: 'CAD',
      source: 'local',
      condition: 'A',
    } as never)

    const donor = (await db.collection('donors').doc(donorId).get()).data()!
    assertNoFields(donor, DONOR_COST_FIELDS, 'donors')

    const donorCosts = (await db.collection('donorCosts').doc(donorId).get()).data()!
    expect(donorCosts.purchaseCost).toBe(40000)
  })

  it('performTeardown: stockItems/{id} has no allocatedCost, teardowns/{id} has no donorCost/allocations/costCheck', async () => {
    await db.collection('skus').doc(SCRN).set({
      skuCode: SCRN, partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL',
      trackingMode: 'serialized', expectedResale: 22000, listPriceRetail: 26000,
      listPriceTier1: 24000, listPriceTier2: 22500, listPriceTier3: 21000, active: true,
    })
    await db.collection('teardownProfiles').doc('IP14P-AB').set({
      profileId: 'IP14P-AB', model: 'IP14P', donorGrade: 'AB', expectedParts: [SCRN],
    })
    await db.collection('donors').doc('donor1').set({
      model: 'IP14P', imei: '011112223334445', imeiBlankReason: '', purchaseDate: new Date('2026-08-01'),
      source: 'local', supplierRef: '', condition: 'A', status: 'intact', teardownId: '',
      resoldBuyerId: '', notes: '',
    })
    await db.collection('donorCosts').doc('donor1').set({
      purchaseCost: 40000, purchaseCurrency: 'CAD', fxRateUsed: null, resoldPrice: null, resoldDate: null,
    })

    const { teardownId, itemsCreated } = await teardownDonor(db, {
      donorId: 'donor1',
      parts: [{ skuCode: SCRN, outcome: 'sellable' }],
    })

    const item = (await db.collection('stockItems').doc(itemsCreated[0]).get()).data()!
    assertNoFields(item, STOCK_ITEM_COST_FIELDS, 'stockItems')

    const teardown = (await db.collection('teardowns').doc(teardownId).get()).data()!
    assertNoFields(teardown, TEARDOWN_COST_FIELDS, 'teardowns')

    const itemCosts = (await db.collection('stockItemCosts').doc(itemsCreated[0]).get()).data()!
    expect(itemCosts.allocatedCost).toBe(40000)
  })

  it('receivePhoneBatch: phoneBatches/{id} has no fxRate/totalPaid/totalCAD, and each donors/{id} it creates has no cost fields', async () => {
    await db.collection('suppliers').doc('supplier1').set({
      supplierId: 'supplier1', name: 'Ali Wholesale', country: 'CN', contact: {}, notes: '', active: true,
    })

    const { batchId, donorIds } = await receivePhoneBatch(db, {
      supplierId: 'supplier1',
      purchaseDate: '2026-08-01',
      currency: 'CAD',
      totalPaidCents: 100000,
      source: 'local',
      phones: [{ model: 'IP14P', imei: '011112223334445', condition: 'A' }],
    } as never)

    const batch = (await db.collection('phoneBatches').doc(batchId).get()).data()!
    assertNoFields(batch, PHONE_BATCH_COST_FIELDS, 'phoneBatches')

    const donor = (await db.collection('donors').doc(donorIds[0]).get()).data()!
    assertNoFields(donor, DONOR_COST_FIELDS, 'donors')
  })

  it('receiveBulkShipment: bulkStock/{skuCode} has no avgLandedCost', async () => {
    await db.collection('skus').doc(BATT).set({
      skuCode: BATT, partType: 'BATT', model: 'IP14P', grade: 'N', source: 'AFT',
      trackingMode: 'bulk', expectedResale: 1500, listPriceRetail: 2200,
      listPriceTier1: 2000, listPriceTier2: 1800, listPriceTier3: 1600, active: true,
    })

    await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1',
      currency: 'USD',
      fxRate: 1.35,
      lines: [{ skuCode: BATT, supplierSku: 'AC-BATT-1', qty: 10, unitCostOriginal: 500 }],
    } as never)

    const stock = (await db.collection('bulkStock').doc(BATT).get()).data()!
    assertNoFields(stock, BULK_STOCK_COST_FIELDS, 'bulkStock')
  })

  it('createOrder + confirmOrder: salesOrders/{id}.lines[] never has unitCost, before or after confirm', async () => {
    await db.collection('config').doc('tax').set({ rates: [{ effectiveFrom: new Date('2010-07-01'), rateBps: 1300 }] })
    await db.collection('skus').doc(BATT).set({
      skuCode: BATT, partType: 'BATT', model: 'IP14P', grade: 'N', source: 'AFT',
      trackingMode: 'bulk', expectedResale: 1500, listPriceRetail: 2200,
      listPriceTier1: 2000, listPriceTier2: 1800, listPriceTier3: 1600, active: true,
    })
    await db.collection('bulkStock').doc(BATT).set({ skuCode: BATT, qtyOnHand: 50, lastReceivedAt: new Date('2026-08-30'), reorderPoint: 0 })
    await db.collection('bulkStockCosts').doc(BATT).set({ avgLandedCost: 1200 })
    await db.collection('buyers').doc('buyer1').set({
      buyerId: 'buyer1', name: 'Test Buyer', type: 'repairShop', tier: 'standard', terms: 'net15', contact: {},
      taxStatus: 'taxable', country: 'CA',
    })

    const quote = await createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 3 }] })
    const quoteDoc = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    for (const line of quoteDoc.lines) assertNoFields(line, ['unitCost'], 'salesOrders.lines[]')

    await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })
    const confirmedDoc = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    for (const line of confirmedDoc.lines) assertNoFields(line, ['unitCost'], 'salesOrders.lines[] (confirmed)')

    const lineCosts = (await db.collection('salesOrderLineCosts').doc(quote.orderId).get()).data()!
    expect(lineCosts.lineCosts).toEqual([1200])
  })
})
