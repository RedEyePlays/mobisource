import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { migrateCostSplit } from '../src/lib/migrateCostSplit.js'

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run this via `npm run test:integration`.')
}

let db: Firestore

beforeAll(() => {
  const app = initializeApp({ projectId: 'demo-mobisource' })
  db = getFirestore(app)
})

afterEach(async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
  await fetch(
    `http://${host}:${port}/emulator/v1/projects/demo-mobisource/databases/(default)/documents`,
    { method: 'DELETE' },
  )
})

describe('migrateCostSplit', () => {
  it('moves stockItems.allocatedCost to stockItemCosts, stripping it from the public doc', async () => {
    await db.collection('stockItems').doc('item1').set({
      itemId: 'item1',
      skuCode: 'MS-SCRN-IP14P-A-PULL',
      donorId: 'donor1',
      allocatedCost: 16925,
      grade: 'A',
      status: 'inStock',
      location: '',
      soldPrice: null,
      soldDate: null,
      buyerId: '',
    })

    const result = await migrateCostSplit(db)
    expect(result.stockItems).toBe(1)

    const item = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item).not.toHaveProperty('allocatedCost')
    const itemCosts = (await db.collection('stockItemCosts').doc('item1').get()).data()!
    expect(itemCosts).toEqual({ allocatedCost: 16925 })
  })

  it('moves bulkStock.avgLandedCost to bulkStockCosts', async () => {
    await db.collection('bulkStock').doc('MS-BATT-IP14P-N-AFT').set({
      skuCode: 'MS-BATT-IP14P-N-AFT',
      qtyOnHand: 25,
      avgLandedCost: 1500,
      reorderPoint: 10,
    })

    const result = await migrateCostSplit(db)
    expect(result.bulkStock).toBe(1)

    const stock = (await db.collection('bulkStock').doc('MS-BATT-IP14P-N-AFT').get()).data()!
    expect(stock).not.toHaveProperty('avgLandedCost')
    const stockCosts = (await db.collection('bulkStockCosts').doc('MS-BATT-IP14P-N-AFT').get()).data()!
    expect(stockCosts).toEqual({ avgLandedCost: 1500 })
  })

  it('moves every donor cost field to donorCosts, exactly, including nulls', async () => {
    await db.collection('donors').doc('donor1').set({
      model: 'IP14P',
      imei: '123456789012345',
      purchaseCost: 40000,
      purchaseCurrency: 'CAD',
      fxRateUsed: null,
      purchaseDate: new Date('2026-08-01'),
      source: 'local',
      condition: 'A',
      status: 'intact',
      resoldPrice: null,
      resoldDate: null,
      notes: '',
    })

    const result = await migrateCostSplit(db)
    expect(result.donors).toBe(1)

    const donor = (await db.collection('donors').doc('donor1').get()).data()!
    expect(donor).not.toHaveProperty('purchaseCost')
    expect(donor).not.toHaveProperty('purchaseCurrency')
    expect(donor).not.toHaveProperty('fxRateUsed')
    expect(donor).not.toHaveProperty('resoldPrice')
    expect(donor).not.toHaveProperty('resoldDate')

    const donorCosts = (await db.collection('donorCosts').doc('donor1').get()).data()!
    expect(donorCosts).toEqual({
      purchaseCost: 40000,
      purchaseCurrency: 'CAD',
      fxRateUsed: null,
      resoldPrice: null,
      resoldDate: null,
    })
  })

  it('moves teardowns.donorCost/allocations/costCheck to teardownCosts', async () => {
    const allocations = [{ skuCode: 'MS-SCRN-IP14P-A-PULL', expectedResale: 22000, sharePct: 1, allocatedCost: 40000 }]
    await db.collection('teardowns').doc('teardown1').set({
      teardownId: 'teardown1',
      donorId: 'donor1',
      donorCost: 40000,
      allocations,
      itemsCreated: ['item1'],
      scrapped: [],
      notHarvested: [],
      costCheck: 40000,
    })

    const result = await migrateCostSplit(db)
    expect(result.teardowns).toBe(1)

    const teardown = (await db.collection('teardowns').doc('teardown1').get()).data()!
    expect(teardown).not.toHaveProperty('donorCost')
    expect(teardown).not.toHaveProperty('allocations')
    expect(teardown).not.toHaveProperty('costCheck')

    const teardownCosts = (await db.collection('teardownCosts').doc('teardown1').get()).data()!
    expect(teardownCosts).toEqual({ donorCost: 40000, allocations, costCheck: 40000 })
  })

  it('moves phoneBatches.fxRate/totalPaid/totalCAD to phoneBatchCosts', async () => {
    await db.collection('phoneBatches').doc('batch1').set({
      batchId: 'batch1',
      supplierId: 'supplier1',
      supplierName: 'Ali Wholesale',
      currency: 'CAD',
      fxRate: null,
      totalPaid: 100000,
      totalCAD: 100000,
      phoneCount: 3,
      donorIds: ['donor1', 'donor2', 'donor3'],
      notes: '',
    })

    const result = await migrateCostSplit(db)
    expect(result.phoneBatches).toBe(1)

    const batch = (await db.collection('phoneBatches').doc('batch1').get()).data()!
    expect(batch).not.toHaveProperty('fxRate')
    expect(batch).not.toHaveProperty('totalPaid')
    expect(batch).not.toHaveProperty('totalCAD')

    const batchCosts = (await db.collection('phoneBatchCosts').doc('batch1').get()).data()!
    expect(batchCosts).toEqual({ fxRate: null, totalPaid: 100000, totalCAD: 100000 })
  })

  it('moves salesOrders.lines[].unitCost to a parallel salesOrderLineCosts.lineCosts[] array, same order', async () => {
    await db.collection('salesOrders').doc('order1').set({
      orderId: 'order1',
      buyerId: 'buyer1',
      lines: [
        { skuCode: 'MS-SCRN-IP14P-A-PULL', itemId: 'item1', qty: 1, listUnitPrice: 24000, unitPrice: 24000, unitCost: 16925 },
        { skuCode: 'MS-BATT-IP14P-N-AFT', qty: 6, listUnitPrice: 1800, unitPrice: 1800, unitCost: 1200 },
      ],
      subtotal: 34800,
      tax: 0,
      total: 34800,
      status: 'confirmed',
    })

    const result = await migrateCostSplit(db)
    expect(result.salesOrders).toBe(1)

    const order = (await db.collection('salesOrders').doc('order1').get()).data()!
    expect(order.lines[0]).not.toHaveProperty('unitCost')
    expect(order.lines[1]).not.toHaveProperty('unitCost')
    expect(order.lines[0]).toMatchObject({ skuCode: 'MS-SCRN-IP14P-A-PULL', itemId: 'item1' })
    expect(order.lines[1]).toMatchObject({ skuCode: 'MS-BATT-IP14P-N-AFT' })

    const lineCosts = (await db.collection('salesOrderLineCosts').doc('order1').get()).data()!
    expect(lineCosts).toEqual({ lineCosts: [16925, 1200] })
  })

  it('is a no-op on a second run, and leaves an already-split doc alone on the first', async () => {
    await db.collection('stockItems').doc('item1').set({
      itemId: 'item1',
      skuCode: 'MS-SCRN-IP14P-A-PULL',
      donorId: 'donor1',
      allocatedCost: 16925,
      grade: 'A',
      status: 'inStock',
      location: '',
      soldPrice: null,
      soldDate: null,
      buyerId: '',
    })
    // Already split, as every new write already produces post-deploy.
    await db.collection('stockItems').doc('item2').set({
      itemId: 'item2',
      skuCode: 'MS-SCRN-IP14P-A-PULL',
      donorId: 'donor1',
      grade: 'A',
      status: 'inStock',
      location: '',
      soldPrice: null,
      soldDate: null,
      buyerId: '',
    })
    await db.collection('stockItemCosts').doc('item2').set({ allocatedCost: 5000 })

    const first = await migrateCostSplit(db)
    expect(first.stockItems).toBe(1) // only item1 needed migrating

    const second = await migrateCostSplit(db)
    expect(second).toEqual({ stockItems: 0, bulkStock: 0, donors: 0, teardowns: 0, phoneBatches: 0, salesOrders: 0 })

    // Re-running changed nothing about either item's cost doc.
    expect((await db.collection('stockItemCosts').doc('item1').get()).data()).toEqual({ allocatedCost: 16925 })
    expect((await db.collection('stockItemCosts').doc('item2').get()).data()).toEqual({ allocatedCost: 5000 })
  })

  it('does nothing when there is nothing to migrate', async () => {
    const result = await migrateCostSplit(db)
    expect(result).toEqual({ stockItems: 0, bulkStock: 0, donors: 0, teardowns: 0, phoneBatches: 0, salesOrders: 0 })
  })
})
