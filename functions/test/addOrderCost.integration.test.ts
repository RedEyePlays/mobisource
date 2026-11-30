import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createOrder } from '../src/lib/createOrder.js'
import { confirmOrder } from '../src/lib/confirmOrder.js'
import { addOrderCost } from '../src/lib/addOrderCost.js'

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

async function seedTaxConfig() {
  await db.collection('config').doc('tax').set({ rates: [{ effectiveFrom: new Date('2010-07-01'), rateBps: 1300 }] })
}

beforeEach(async () => {
  await seedTaxConfig()
})

const SCRN = 'MS-SCRN-IP14P-A-PULL'

async function seedSku() {
  await db.collection('skus').doc(SCRN).set({
    skuCode: SCRN, partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL',
    trackingMode: 'serialized', expectedResale: 22000,
    listPriceRetail: 26000, listPriceTier1: 24000, listPriceTier2: 22500, listPriceTier3: 21000,
    active: true,
  })
}

// docs/SCHEMA.md §22: allocatedCost lives on the sibling stockItemCosts/{itemId}
// doc now, never on stockItems itself.
async function seedItem(id: string) {
  await db.collection('stockItems').doc(id).set({
    itemId: id, skuCode: SCRN, donorId: 'donor1', grade: 'A',
    status: 'inStock', location: '', createdAt: new Date('2026-08-30'),
    soldPrice: null, soldDate: null, buyerId: '',
  })
  await db.collection('stockItemCosts').doc(id).set({ allocatedCost: 16925 })
}

async function seedBuyer(id: string, overrides: Record<string, unknown> = {}) {
  await db.collection('buyers').doc(id).set({
    buyerId: id, name: 'Test Buyer', type: 'exporter', tier: 'standard', terms: 'net15', contact: {},
    ...overrides,
  })
}

async function confirmedOrder(overrides: Parameters<typeof createOrder>[1] = { buyerId: 'buyer1', itemIds: ['item1'] }) {
  const quote = await createOrder(db, overrides)
  await confirmOrder(db, { orderId: quote.orderId, ...(quote.currency === 'USD' ? { fxRate: 1.38 } : {}) })
  return quote.orderId
}

async function countDocs(collection: string) {
  const snap = await db.collection(collection).get()
  return snap.size
}

describe('addOrderCost', () => {
  it('adds a CAD cost to a confirmed order', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    const result = await addOrderCost(db, { orderId, type: 'shipping', amount: 3500 })
    expect(result.amountCAD).toBe(3500)

    const costs = (await db.collection('salesOrders').doc(orderId).collection('costs').get()).docs
    expect(costs).toHaveLength(1)
    expect(costs[0].data()).toMatchObject({
      orderId,
      type: 'shipping',
      currency: 'CAD',
      amount: 3500,
      amountCAD: 3500,
      note: '',
    })
  })

  it('defaults currency to CAD and accepts an explicit note', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    await addOrderCost(db, { orderId, type: 'paymentFee', amount: 1200, note: 'PayPal fee' })

    const costs = (await db.collection('salesOrders').doc(orderId).collection('costs').get()).docs
    expect(costs[0].data()).toMatchObject({ currency: 'CAD', amount: 1200, amountCAD: 1200, note: 'PayPal fee' })
  })

  it('converts a USD cost to CAD at the order\'s own frozen fxRate', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder({
      buyerId: 'buyer1',
      itemIds: ['item1'],
      currency: 'USD',
      fxRate: 1.3,
      unitPricesOriginal: [28000],
    })

    const result = await addOrderCost(db, { orderId, type: 'courier', currency: 'USD', amount: 3000 })
    // order was confirmed (in confirmedOrder helper) at fxRate 1.38
    expect(result.amountCAD).toBe(Math.round(3000 * 1.38))

    const costs = (await db.collection('salesOrders').doc(orderId).collection('costs').get()).docs
    expect(costs[0].data()).toMatchObject({ currency: 'USD', amount: 3000, amountCAD: Math.round(3000 * 1.38) })
  })

  it('rejects a USD cost on a CAD order — there is no frozen rate to convert it at', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    await expect(addOrderCost(db, { orderId, type: 'courier', currency: 'USD', amount: 3000 })).rejects.toThrow(
      /no frozen rate/,
    )
  })

  it('allows a correction as a new negative entry, never editing the original', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    await addOrderCost(db, { orderId, type: 'shipping', amount: 3500 })
    await addOrderCost(db, { orderId, type: 'shipping', amount: -1000, note: 'Correction: overcharged' })

    const costs = (await db.collection('salesOrders').doc(orderId).collection('costs').get()).docs
    expect(costs).toHaveLength(2)
    const total = costs.reduce((sum, d) => sum + (d.data().amountCAD as number), 0)
    expect(total).toBe(2500)
  })

  it('rejects adding a cost to a still-quoted order', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    await expect(addOrderCost(db, { orderId: quote.orderId, type: 'shipping', amount: 3500 })).rejects.toThrow(
      /confirmed, shipped, or paid/,
    )
    expect(await countDocs('salesOrders')).toBe(1)
  })

  it('rejects an invalid cost type', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    await expect(addOrderCost(db, { orderId, type: 'bribery', amount: 100 })).rejects.toThrow(/type/)
  })

  it('rejects a non-integer amount', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const orderId = await confirmedOrder()

    await expect(addOrderCost(db, { orderId, type: 'shipping', amount: 35.5 })).rejects.toThrow(/integer/)
  })

  it('rejects a cost for a nonexistent order', async () => {
    await expect(addOrderCost(db, { orderId: 'no-such-order', type: 'shipping', amount: 100 })).rejects.toThrow(
      /not found/,
    )
  })
})
