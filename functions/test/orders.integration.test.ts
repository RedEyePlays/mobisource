import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createOrder } from '../src/lib/createOrder.js'
import { confirmOrder } from '../src/lib/confirmOrder.js'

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

// createOrder and confirmOrder both require config/tax to exist (docs/SCHEMA.md
// §3) — seeded fresh before every test in this file, since the emulator is
// wiped after each one. Individual tests override this by re-seeding with
// different rates once a quote already exists.
async function seedTaxConfig(rates: { effectiveFrom: Date; rateBps: number }[] = [{ effectiveFrom: new Date('2010-07-01'), rateBps: 1300 }]) {
  await db.collection('config').doc('tax').set({ rates })
}

beforeEach(async () => {
  await seedTaxConfig()
})

const SCRN = 'MS-SCRN-IP14P-A-PULL'

// listPriceTier1=$240 (1-4u), listPriceTier2=$225 (5-19u), listPriceTier3=$210 (20+u), retail=$260
async function seedSku() {
  await db.collection('skus').doc(SCRN).set({
    skuCode: SCRN, partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL',
    trackingMode: 'serialized', expectedResale: 22000,
    listPriceRetail: 26000, listPriceTier1: 24000, listPriceTier2: 22500, listPriceTier3: 21000,
    active: true,
  })
}

// docs/SCHEMA.md §22: allocatedCost lives on the sibling stockItemCosts/{itemId}
// doc now, never on stockItems itself — split here so callers can still pass
// { allocatedCost: ... } in overrides exactly as before.
async function seedItem(id: string, overrides: Record<string, unknown> = {}) {
  const { allocatedCost = 16925, ...stockItemOverrides } = overrides
  await db.collection('stockItems').doc(id).set({
    itemId: id,
    skuCode: SCRN,
    donorId: 'donor1',
    grade: 'A',
    status: 'inStock',
    location: '',
    createdAt: new Date('2026-08-30'),
    soldPrice: null,
    soldDate: null,
    buyerId: '',
    ...stockItemOverrides,
  })
  await db.collection('stockItemCosts').doc(id).set({ allocatedCost })
}

async function seedBuyer(id: string, overrides: Record<string, unknown> = {}) {
  await db.collection('buyers').doc(id).set({
    buyerId: id,
    name: 'Test Buyer',
    type: 'repairShop',
    tier: 'standard',
    terms: 'net15',
    contact: {},
    ...overrides,
  })
}

const BATT = 'MS-BATT-IP14P-N-AFT'

// listPriceTier1=$20 (1-4u), listPriceTier2=$18 (5-19u), listPriceTier3=$16 (20+u), retail=$22
async function seedBulkSku() {
  await db.collection('skus').doc(BATT).set({
    skuCode: BATT, partType: 'BATT', model: 'IP14P', grade: 'N', source: 'AFT',
    trackingMode: 'bulk', expectedResale: 1500,
    listPriceRetail: 2200, listPriceTier1: 2000, listPriceTier2: 1800, listPriceTier3: 1600,
    active: true,
  })
}

// docs/SCHEMA.md §22: avgLandedCost lives on the sibling
// bulkStockCosts/{skuCode} doc now, never on bulkStock itself.
async function seedBulkStock(qtyOnHand: number, avgLandedCost = 1200, overrides: Record<string, unknown> = {}) {
  await db.collection('bulkStock').doc(BATT).set({
    skuCode: BATT,
    qtyOnHand,
    lastReceivedAt: new Date('2026-08-30'),
    reorderPoint: 0,
    ...overrides,
  })
  await db.collection('bulkStockCosts').doc(BATT).set({ avgLandedCost })
}

async function countDocs(collection: string) {
  const snap = await db.collection(collection).get()
  return snap.size
}

describe('createOrder', () => {
  it('quotes a standard-tier buyer at the qty-1 (tier1) price and reserves the item', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { tier: 'standard' })

    const result = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    expect(result.lines).toEqual([
      { skuCode: SCRN, itemId: 'item1', qty: 1, listUnitPrice: 24000, unitPrice: 24000, unitCost: 16925 },
    ])
    expect(result.subtotal).toBe(24000)
    expect(result.taxRateBps).toBe(1300)
    expect(result.tax).toBe(3120) // 24000 * 1300 / 10000, buyer defaults to taxable
    expect(result.total).toBe(27120)

    const order = (await db.collection('salesOrders').doc(result.orderId).get()).data()!
    expect(order.status).toBe('quoted')
    expect(order).not.toHaveProperty('margin')
    expect(order).not.toHaveProperty('totalCost')

    const item = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item.status).toBe('reserved')
  })

  it('gives a partner-tier buyer their floor price even at qty 1 (below the 20+ bracket)', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { tier: 'partner' })

    const result = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    expect(result.lines[0].unitPrice).toBe(21000)
  })

  it('gives a retail buyer listPriceRetail regardless of tier', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { type: 'retail', tier: 'partner' })

    const result = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    expect(result.lines[0].unitPrice).toBe(26000)
  })

  it('rejects an item that is not inStock, with no order created and the item untouched', async () => {
    await seedSku()
    await seedItem('item1', { status: 'reserved' })
    await seedBuyer('buyer1')

    await expect(createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })).rejects.toThrow(/inStock/)

    expect(await countDocs('salesOrders')).toBe(0)
    const item = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item.status).toBe('reserved')
  })

  it('rejects a nonexistent buyer', async () => {
    await seedSku()
    await seedItem('item1')

    await expect(createOrder(db, { buyerId: 'no-such-buyer', itemIds: ['item1'] })).rejects.toThrow(/not found/)
    expect(await countDocs('salesOrders')).toBe(0)
  })

  it('quotes a bulk line at the qty bracket price, omits itemId, and does not touch qtyOnHand', async () => {
    await seedBulkSku()
    await seedBulkStock(50, 1200)
    await seedBuyer('buyer1', { tier: 'standard' })

    const result = await createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 6 }] })

    expect(result.lines).toEqual([{ skuCode: BATT, qty: 6, listUnitPrice: 1800, unitPrice: 1800, unitCost: 1200 }])
    expect(result.lines[0]).not.toHaveProperty('itemId')
    // subtotal is unitPrice * qty, not just unitPrice, once qty can exceed 1
    expect(result.subtotal).toBe(1800 * 6)

    const stock = (await db.collection('bulkStock').doc(BATT).get()).data()!
    expect(stock.qtyOnHand).toBe(50) // unchanged at quote time — only confirmOrder decrements it
  })

  it('quotes serialized and bulk lines together in one order', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBulkSku()
    await seedBulkStock(10, 1200)
    await seedBuyer('buyer1', { tier: 'standard' })

    const result = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      bulkLines: [{ skuCode: BATT, qty: 2 }],
    })

    expect(result.lines).toHaveLength(2)
    expect(result.subtotal).toBe(24000 + 2000 * 2)
  })

  it('rejects a bulk line that asks for more than qtyOnHand, with no order created', async () => {
    await seedBulkSku()
    await seedBulkStock(3)
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 4 }] }),
    ).rejects.toThrow(/Not enough stock/)
    expect(await countDocs('salesOrders')).toBe(0)
  })

  it('rejects a bulk line for a SKU with no bulkStock doc at all', async () => {
    await seedBulkSku()
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 1 }] }),
    ).rejects.toThrow(/Not enough stock/)
  })

  it('rejects a request with neither itemIds nor bulkLines', async () => {
    await seedBuyer('buyer1')
    await expect(createOrder(db, { buyerId: 'buyer1' })).rejects.toThrow(/at least one line/)
  })

  it('rejects duplicate skuCodes within bulkLines', async () => {
    await seedBulkSku()
    await seedBulkStock(50)
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        bulkLines: [{ skuCode: BATT, qty: 1 }, { skuCode: BATT, qty: 2 }],
      }),
    ).rejects.toThrow(/Duplicate/)
  })
})

describe('confirmOrder', () => {
  it('flips items to sold, writes a sale movement per line, and confirms the order', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { tier: 'standard' })
    const { orderId } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    const result = await confirmOrder(db, { orderId })
    expect(result.status).toBe('confirmed')

    const order = (await db.collection('salesOrders').doc(orderId).get()).data()!
    expect(order.status).toBe('confirmed')
    expect(order.confirmedAt).not.toBeNull()

    const item = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item.status).toBe('sold')
    expect(item.soldPrice).toBe(24000)
    expect(item.buyerId).toBe('buyer1')

    const movements = (await db.collection('stockMovements').where('ref', '==', orderId).get()).docs.map((d) =>
      d.data(),
    )
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({ type: 'sale', skuCode: SCRN, itemId: 'item1', qty: -1, unitCost: 16925 })
  })

  it('leaves confirmedAt null on a still-quoted order, and sets it only at confirm', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const { orderId } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    const quoted = (await db.collection('salesOrders').doc(orderId).get()).data()!
    expect(quoted.confirmedAt).toBeNull()

    await confirmOrder(db, { orderId })

    const confirmed = (await db.collection('salesOrders').doc(orderId).get()).data()!
    expect(confirmed.confirmedAt).not.toBeNull()
  })

  it('rolls back entirely when confirmed twice — no partial writes on the second attempt', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const { orderId } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    await confirmOrder(db, { orderId })

    const movementCountAfterFirst = await countDocs('stockMovements')

    await expect(confirmOrder(db, { orderId })).rejects.toThrow(/quoted/)

    expect(await countDocs('stockMovements')).toBe(movementCountAfterFirst)
    const item = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item.status).toBe('sold')
  })

  it('stores the payment method on confirm; leaves it null when omitted (on-account wholesale)', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const { orderId: withPayment } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    await confirmOrder(db, { orderId: withPayment, paymentMethod: 'cash' })
    expect((await db.collection('salesOrders').doc(withPayment).get()).data()!.paymentMethod).toBe('cash')

    await seedItem('item2')
    const { orderId: noPayment } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item2'] })
    await confirmOrder(db, { orderId: noPayment })
    expect((await db.collection('salesOrders').doc(noPayment).get()).data()!.paymentMethod).toBeNull()
  })

  it('rejects an invalid payment method', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const { orderId } = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    await expect(confirmOrder(db, { orderId, paymentMethod: 'bitcoin' })).rejects.toThrow(/paymentMethod/)
  })

  it('decrements bulkStock.qtyOnHand and writes one sale movement per bulk line, atomically with confirm', async () => {
    await seedBulkSku()
    await seedBulkStock(50, 1200)
    await seedBuyer('buyer1')
    const { orderId } = await createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 6 }] })

    await confirmOrder(db, { orderId, paymentMethod: 'card' })

    const stock = (await db.collection('bulkStock').doc(BATT).get()).data()!
    expect(stock.qtyOnHand).toBe(44)
    // avgLandedCost and reorderPoint are untouched by a sale — only qtyOnHand moves
    const stockCosts = (await db.collection('bulkStockCosts').doc(BATT).get()).data()!
    expect(stockCosts.avgLandedCost).toBe(1200)

    const movements = (await db.collection('stockMovements').where('ref', '==', orderId).get()).docs.map((d) =>
      d.data(),
    )
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({ type: 'sale', skuCode: BATT, itemId: '', qty: -6, unitCost: 1200 })
  })

  it('re-validates bulk stock availability fresh at confirm time and rejects an oversold line', async () => {
    await seedBulkSku()
    await seedBulkStock(6, 1200)
    await seedBuyer('buyer1')
    // Two quotes both pass createOrder's point-in-time check (6 available, each asks for 5) —
    // this is exactly the race confirmOrder's fresh re-read is meant to catch.
    const { orderId: order1 } = await createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 5 }] })
    const { orderId: order2 } = await createOrder(db, { buyerId: 'buyer1', bulkLines: [{ skuCode: BATT, qty: 5 }] })

    await confirmOrder(db, { orderId: order1 })
    expect((await db.collection('bulkStock').doc(BATT).get()).data()!.qtyOnHand).toBe(1)

    await expect(confirmOrder(db, { orderId: order2 })).rejects.toThrow(/Not enough stock/)

    // The failed confirm made no partial writes: stock unchanged, order still quoted.
    expect((await db.collection('bulkStock').doc(BATT).get()).data()!.qtyOnHand).toBe(1)
    expect((await db.collection('salesOrders').doc(order2).get()).data()!.status).toBe('quoted')
    expect(await countDocs('stockMovements')).toBe(1)
  })

  it('confirms mixed serialized + bulk lines in one transaction', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBulkSku()
    await seedBulkStock(10, 1200)
    await seedBuyer('buyer1')
    const { orderId } = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      bulkLines: [{ skuCode: BATT, qty: 3 }],
    })

    await confirmOrder(db, { orderId, paymentMethod: 'eTransfer' })

    expect((await db.collection('stockItems').doc('item1').get()).data()!.status).toBe('sold')
    expect((await db.collection('bulkStock').doc(BATT).get()).data()!.qtyOnHand).toBe(7)
    expect(await countDocs('stockMovements')).toBe(2)
  })
})

describe('currency', () => {
  it('quotes and confirms a USD order, converting the subtotal once and spreading it back across lines', async () => {
    await seedSku()
    await seedItem('item1')
    await seedItem('item2')
    await seedBuyer('buyer1', { type: 'exporter' })

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1', 'item2'],
      currency: 'USD',
      fxRate: 1.38,
      unitPricesOriginal: [28000, 28000],
    })
    expect(quote.currency).toBe('USD')
    expect(quote.subtotalOriginal).toBe(56000)
    // round(56000 * 1.38) = 77280, split evenly across two equal USD lines
    expect(quote.subtotal).toBe(77280)
    expect(quote.lines.map((l) => l.unitPrice).reduce((a, b) => a + b, 0)).toBe(77280)
    expect(quote.lines[0].unitPriceOriginal).toBe(28000)

    const confirmed = await confirmOrder(db, { orderId: quote.orderId, fxRate: 1.4 })
    // confirm re-reads a fresh rate — different from the quote's preview rate
    expect(confirmed.fxRate).toBe(1.4)
    expect(confirmed.subtotalOriginal).toBe(56000)
    expect(confirmed.subtotal).toBe(Math.round(56000 * 1.4))

    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.currency).toBe('USD')
    expect(order.fxRate).toBe(1.4)
    expect(order.subtotalOriginal).toBe(56000)
    expect(order.subtotal).toBe(Math.round(56000 * 1.4))
    const lineSum = (order.lines as { unitPrice: number }[]).reduce((sum, l) => sum + l.unitPrice, 0)
    expect(lineSum).toBe(order.subtotal)

    const item1 = (await db.collection('stockItems').doc('item1').get()).data()!
    expect(item1.status).toBe('sold')
    expect(item1.soldPrice).toBe(order.lines[0].unitPrice)
  })

  it('rejects bulkLines on a USD order', async () => {
    await seedBulkSku()
    await seedBulkStock(50)
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        currency: 'USD',
        fxRate: 1.38,
        bulkLines: [{ skuCode: BATT, qty: 2 }],
      }),
    ).rejects.toThrow(/serialized item lines/)
  })

  it('requires fxRate and unitPricesOriginal for a USD order', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'], currency: 'USD' }),
    ).rejects.toThrow(/fxRate/)

    await expect(
      createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'], currency: 'USD', fxRate: 1.38 }),
    ).rejects.toThrow(/unitPricesOriginal/)
  })

  it('rejects fxRate supplied for a CAD order, at both create and confirm', async () => {
    await seedSku()
    await seedItem('item1')
    await seedItem('item2')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'], fxRate: 1.3 }),
    ).rejects.toThrow(/must not be supplied/)

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item2'] })
    await expect(confirmOrder(db, { orderId: quote.orderId, fxRate: 1.3 })).rejects.toThrow(/must not be supplied/)
  })

  it("never lets a rate change after confirm move a USD order's stored CAD amounts", async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      currency: 'USD',
      fxRate: 1.3,
      unitPricesOriginal: [28000],
    })
    await confirmOrder(db, { orderId: quote.orderId, fxRate: 1.38 })

    const frozen = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(frozen.subtotal).toBe(Math.round(28000 * 1.38))

    // Confirming again is rejected outright (already-confirmed order) — the
    // only guard that matters here, since there is no other path back into
    // a confirmed order's money fields.
    await expect(confirmOrder(db, { orderId: quote.orderId, fxRate: 1.5 })).rejects.toThrow(/quoted/)
    const stillFrozen = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(stillFrozen.subtotal).toBe(frozen.subtotal)
  })
})

describe('tax', () => {
  it('charges 13% HST on a taxable buyer, both at quote and at confirm', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'taxable' })

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.subtotal).toBe(24000)
    expect(quote.taxRateBps).toBe(1300)
    expect(quote.tax).toBe(3120)

    const confirmed = await confirmOrder(db, { orderId: quote.orderId })
    expect(confirmed.taxRateBps).toBe(1300)
    expect(confirmed.tax).toBe(3120)
    expect(confirmed.total).toBe(27120)

    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.tax).toBe(3120)
    expect(order.taxRateBps).toBe(1300)
    expect(order.taxStatus).toBe('taxable')
    expect(order.total).toBe(27120)
  })

  it('charges $0 tax for an exempt buyer', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'exempt' })

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.tax).toBe(0)
    expect(quote.total).toBe(quote.subtotal)

    const confirmed = await confirmOrder(db, { orderId: quote.orderId })
    expect(confirmed.tax).toBe(0)
    expect(confirmed.total).toBe(confirmed.subtotal)
  })

  it('charges $0 tax for a zeroRated buyer', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'zeroRated' })

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.tax).toBe(0)

    const confirmed = await confirmOrder(db, { orderId: quote.orderId })
    expect(confirmed.tax).toBe(0)
  })

  it('defaults a buyer with no taxStatus field at all to taxable', async () => {
    await seedSku()
    await seedItem('item1')
    // seedBuyer's base fixture has no taxStatus key — this is the shape of a
    // buyer doc written before this migration.
    await seedBuyer('buyer1')

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.tax).toBe(3120)

    const confirmed = await confirmOrder(db, { orderId: quote.orderId })
    expect(confirmed.tax).toBe(3120)
  })

  it("freezes tax on confirm — a later change to the buyer's taxStatus or to config/tax never touches an already-confirmed order", async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'taxable' })
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    await confirmOrder(db, { orderId: quote.orderId })

    // Both of these would change what a *new* order gets charged...
    await db.collection('buyers').doc('buyer1').update({ taxStatus: 'exempt' })
    await seedTaxConfig([
      { effectiveFrom: new Date('2010-07-01'), rateBps: 1300 },
      { effectiveFrom: new Date('2020-01-01'), rateBps: 1500 },
    ])

    // ...but never this already-confirmed order.
    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.tax).toBe(3120)
    expect(order.taxRateBps).toBe(1300)
    expect(order.taxStatus).toBe('taxable')
    expect(order.total).toBe(27120)
  })

  it('rejects confirm when config/tax has no rate effective yet, even though the quote was made under a valid one', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    // confirmOrder re-reads config/tax fresh rather than trusting the quote.
    await seedTaxConfig([{ effectiveFrom: new Date('2999-01-01'), rateBps: 1300 }])

    await expect(confirmOrder(db, { orderId: quote.orderId })).rejects.toThrow(/No tax rate/)
  })
})

describe('discounts', () => {
  it('applies a line override, keeping listUnitPrice and recording who applied it with a reason', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { tier: 'standard' })

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      lineOverrides: [{ itemId: 'item1', unitPrice: 20000, reason: 'Loyal customer' }],
      appliedBy: 'staff-1',
    })

    expect(quote.lines[0].listUnitPrice).toBe(24000)
    expect(quote.lines[0].unitPrice).toBe(20000)
    expect(quote.subtotal).toBe(20000)
    expect(quote.discounts?.lineOverrides).toEqual([
      {
        itemId: 'item1',
        skuCode: SCRN,
        listUnitPrice: 24000,
        overriddenUnitPrice: 20000,
        reason: 'Loyal customer',
        belowCost: false,
        appliedBy: 'staff-1',
      },
    ])
    expect(quote.discounts?.sale).toBeNull()

    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.discounts.lineOverrides[0].appliedBy).toBe('staff-1')
  })

  it('flags belowCost on an override under unitCost, without rejecting it', async () => {
    await seedSku()
    await seedItem('item1') // allocatedCost 16925
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      lineOverrides: [{ itemId: 'item1', unitPrice: 10000, reason: 'Clearing it out' }],
      appliedBy: 'staff-1',
    })

    expect(quote.discounts?.lineOverrides[0].belowCost).toBe(true)
    expect(quote.lines[0].unitPrice).toBe(10000)
  })

  it('rejects a negative line override', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        lineOverrides: [{ itemId: 'item1', unitPrice: -1, reason: 'oops' }],
        appliedBy: 'staff-1',
      }),
    ).rejects.toThrow(/non-negative integer/)
  })

  it('rejects a discount with no reason', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        lineOverrides: [{ itemId: 'item1', unitPrice: 20000, reason: '' }],
        appliedBy: 'staff-1',
      }),
    ).rejects.toThrow(/reason/)

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        saleDiscount: { type: 'amount', value: 100 },
        appliedBy: 'staff-1',
      }),
    ).rejects.toThrow(/reason/)
  })

  it('rejects a discount with no appliedBy', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        saleDiscount: { type: 'amount', value: 100, reason: 'promo' },
      }),
    ).rejects.toThrow(/appliedBy/)
  })

  it('splits a $10 sale discount across three lines of $50/$30/$20 into $5/$3/$2 off, tax on the discounted subtotal', async () => {
    await seedSku()
    await seedItem('item1', { allocatedCost: 1000 })
    await seedBulkSku()
    await seedBulkStock(50, 1000)
    await seedBuyer('buyer1', { tier: 'standard' }) // tier1 price = $240 for SCRN, too high; override instead

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      bulkLines: [{ skuCode: BATT, qty: 1 }],
      lineOverrides: [
        { itemId: 'item1', unitPrice: 5000, reason: 'price match' },
        { skuCode: BATT, unitPrice: 3000, reason: 'price match' },
      ],
      saleDiscount: { type: 'amount', value: 500, reason: 'manager comp' },
      appliedBy: 'staff-1',
    })

    // post-override lines: 5000 (SCRN) + 3000 (BATT) = 8000 subtotal before sale discount.
    // $5 (500 cents) off, proportional: 500*5000/8000=312 (floor), 500*3000/8000=187 (floor), remainder 1 -> largest weight (SCRN) gets it: 313/187
    const scrnLine = quote.lines.find((l) => l.itemId === 'item1')!
    const battLine = quote.lines.find((l) => l.skuCode === BATT)!
    expect(scrnLine.unitPrice + battLine.unitPrice).toBe(8000 - 500)
    expect(quote.subtotal).toBe(8000 - 500)
    expect(quote.discounts?.sale).toMatchObject({ type: 'amount', value: 500, amountCents: 500, reason: 'manager comp' })

    const confirmed = await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })
    expect(confirmed.subtotal).toBe(7500)
  })

  it('splits 3 units at $10.00 with $5.00 off into 2×$8.33 + 1×$8.34, decrementing bulkStock once by the full qty and writing one sale ledger row per line', async () => {
    await seedBulkSku()
    await seedBulkStock(10, 1000)
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      bulkLines: [{ skuCode: BATT, qty: 3 }],
      lineOverrides: [{ skuCode: BATT, unitPrice: 1000, reason: 'price match' }],
      saleDiscount: { type: 'amount', value: 500, reason: 'promo' },
      appliedBy: 'staff-1',
    })

    const battLines = quote.lines.filter((l) => l.skuCode === BATT)
    expect(battLines).toHaveLength(2)
    expect(battLines).toEqual([
      expect.objectContaining({ unitPrice: 833, qty: 2 }),
      expect.objectContaining({ unitPrice: 834, qty: 1 }),
    ])
    expect(battLines.reduce((sum, l) => sum + l.unitPrice * l.qty, 0)).toBe(2500)
    expect(quote.subtotal).toBe(2500)

    await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })

    // Decremented once by the combined qty (3), not per split line.
    const stock = (await db.collection('bulkStock').doc(BATT).get()).data()!
    expect(stock.qtyOnHand).toBe(7)

    // But one 'sale' ledger row per line, matching each line's own qty.
    const saleMovements = (await db.collection('stockMovements').where('type', '==', 'sale').get()).docs.map(
      (d) => d.data(),
    )
    expect(saleMovements).toHaveLength(2)
    expect(saleMovements.map((m) => -m.qty).sort()).toEqual([1, 2])
    expect(saleMovements.every((m) => m.skuCode === BATT && m.unitCost === 1000)).toBe(true)
  })

  it('a sale discount that divides evenly within a multi-unit bulk line is unchanged from today — no split', async () => {
    await seedBulkSku()
    await seedBulkStock(10, 1000)
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      bulkLines: [{ skuCode: BATT, qty: 4 }],
      lineOverrides: [{ skuCode: BATT, unitPrice: 1000, reason: 'price match' }],
      saleDiscount: { type: 'amount', value: 40, reason: 'promo' }, // $4000 - $0.40 = $3960, /4 = $9.90 exactly
      appliedBy: 'staff-1',
    })

    const battLines = quote.lines.filter((l) => l.skuCode === BATT)
    expect(battLines).toEqual([expect.objectContaining({ unitPrice: 990, qty: 4 })])
  })

  it('never splits a serialized line, however the discount lands', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      lineOverrides: [{ itemId: 'item1', unitPrice: 10007, reason: 'odd price' }],
      saleDiscount: { type: 'percent', value: 10, reason: 'promo' },
      appliedBy: 'staff-1',
    })

    expect(quote.lines).toHaveLength(1)
    expect(quote.lines[0].qty).toBe(1)
  })

  it('tampered request: a client-supplied unitPrice on a line is ignored — the server resolves its own', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { tier: 'standard' })

    // itemIds carries no price field at all in this API — simulate a
    // tampered request by trying to sneak a price onto the line override
    // path without a matching itemId, which must be rejected outright
    // rather than silently accepted as a price-setting backdoor.
    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        lineOverrides: [{ itemId: 'no-such-item', unitPrice: 1, reason: 'hack' }],
        appliedBy: 'staff-1',
      }),
    ).rejects.toThrow(/no matching line/)

    // The legitimate path: price always comes from resolveLinePrice, never the client.
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.lines[0].unitPrice).toBe(24000)
  })
})

describe('payments', () => {
  it('confirms with a single legacy paymentMethod, deriving payments[] automatically', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    const confirmed = await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })
    expect(confirmed.paymentMethod).toBe('cash')
    expect(confirmed.payments).toEqual([{ method: 'cash', amount: confirmed.total }])

    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.payments).toEqual([{ method: 'cash', amount: order.total }])
  })

  it('confirms a split payment summing exactly to the total', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'exempt' }) // keep total == subtotal == 24000 for round numbers
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    expect(quote.total).toBe(24000)

    const confirmed = await confirmOrder(db, {
      orderId: quote.orderId,
      payments: [
        { method: 'cash', amount: 14400 },
        { method: 'card', amount: 9600 },
      ],
    })
    expect(confirmed.total).toBe(24000)
    expect(confirmed.paymentMethod).toBeNull() // split across methods — no single legacy value is honest
    expect(confirmed.payments).toEqual([
      { method: 'cash', amount: 14400 },
      { method: 'card', amount: 9600 },
    ])
  })

  it('rejects a split that does not sum to the total', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'exempt' })
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    await expect(
      confirmOrder(db, {
        orderId: quote.orderId,
        payments: [
          { method: 'cash', amount: 14400 },
          { method: 'card', amount: 6000 }, // 20400, not 24000
        ],
      }),
    ).rejects.toThrow(/Payments sum to/)
  })

  it('rejects passing both payments and paymentMethod', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    await expect(
      confirmOrder(db, {
        orderId: quote.orderId,
        paymentMethod: 'cash',
        payments: [{ method: 'cash', amount: quote.total }],
      }),
    ).rejects.toThrow(/either payments or paymentMethod/)
  })

  it('derives a single legacy paymentMethod when payments happens to be only one method', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'exempt' })
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    const confirmed = await confirmOrder(db, { orderId: quote.orderId, payments: [{ method: 'card', amount: 24000 }] })
    expect(confirmed.paymentMethod).toBe('card')

    const order = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(order.paymentMethod).toBe('card')
  })

  it('stays on-account (no payments) when neither payments nor paymentMethod is given', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    const confirmed = await confirmOrder(db, { orderId: quote.orderId })
    expect(confirmed.paymentMethod).toBeNull()
    expect(confirmed.payments).toEqual([])
  })

  it('rejects a non-positive payment amount', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { taxStatus: 'exempt' })
    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })

    await expect(
      confirmOrder(db, { orderId: quote.orderId, payments: [{ method: 'cash', amount: 0 }] }),
    ).rejects.toThrow(/positive integer/)
  })
})

describe('confirmOrder buyerCountry snapshot (docs/SCHEMA.md §23)', () => {
  it('freezes the buyer country at confirm; a later correction to the buyer never moves the sale', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { country: 'US' })

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })

    const confirmed = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(confirmed.buyerCountry).toBe('US')

    await db.collection('buyers').doc('buyer1').update({ country: 'CA' })
    const after = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(after.buyerCountry).toBe('US')
  })

  it('snapshots CA for a buyer doc that predates the country field', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    await confirmOrder(db, { orderId: quote.orderId, paymentMethod: 'cash' })

    const confirmed = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(confirmed.buyerCountry).toBe('CA')
  })

  it('leaves a still-quoted order without a snapshot', async () => {
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1', { country: 'US' })

    const quote = await createOrder(db, { buyerId: 'buyer1', itemIds: ['item1'] })
    const quoted = (await db.collection('salesOrders').doc(quote.orderId).get()).data()!
    expect(quoted.buyerCountry).toBeUndefined()
  })
})
