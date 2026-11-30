import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createOrder } from '../src/lib/createOrder.js'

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

const SCRN = 'MS-SCRN-IP14P-A-PULL'

async function seedTaxConfig() {
  await db.collection('config').doc('tax').set({ rates: [{ effectiveFrom: new Date('2010-07-01'), rateBps: 1300 }] })
}

async function seedSalesConfig(staffDiscountLimitPct: number) {
  await db.collection('config').doc('sales').set({ staffDiscountLimitPct, defaultUsdCadRate: null })
}

async function seedSku() {
  await db.collection('skus').doc(SCRN).set({
    skuCode: SCRN, partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL',
    trackingMode: 'serialized', expectedResale: 22000,
    listPriceRetail: 26000, listPriceTier1: 24000, listPriceTier2: 22500, listPriceTier3: 21000,
    active: true,
  })
}

async function seedItem(id: string) {
  await db.collection('stockItems').doc(id).set({
    itemId: id, skuCode: SCRN, donorId: 'donor1', grade: 'A', status: 'inStock', location: '',
    createdAt: new Date('2026-08-30'), soldPrice: null, soldDate: null, buyerId: '',
  })
  await db.collection('stockItemCosts').doc(id).set({ allocatedCost: 16925 })
}

async function seedBuyer(id: string) {
  await db.collection('buyers').doc(id).set({
    buyerId: id, name: 'Test Buyer', type: 'repairShop', tier: 'standard', terms: 'net15',
    contact: {}, taxStatus: 'taxable', country: 'CA',
  })
}

describe('server-side discount enforcement (docs/SCHEMA.md §22)', () => {
  it('rejects a staff caller pricing a line below its own cost, even with no discount config at all', async () => {
    await seedTaxConfig()
    await seedSku()
    await seedItem('item1') // allocatedCost 16925
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        lineOverrides: [{ itemId: 'item1', unitPrice: 10000, reason: 'clearing it out' }],
        appliedBy: 'staff-1',
        callerRole: 'staff',
      }),
    ).rejects.toThrow(/below cost.*requires a manager/)
  })

  it('allows a manager to price a line below cost', async () => {
    await seedTaxConfig()
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      lineOverrides: [{ itemId: 'item1', unitPrice: 10000, reason: 'clearing it out' }],
      appliedBy: 'manager-1',
      callerRole: 'manager',
    })
    expect(quote.lines[0].unitPrice).toBe(10000)
  })

  it('rejects a staff caller discounting past the configured limit', async () => {
    await seedTaxConfig()
    await seedSalesConfig(10) // 10% max for staff
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    // tier1 price 24000; a 20% sale discount is double the 10% staff limit.
    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        saleDiscount: { type: 'percent', value: 20, reason: 'loyalty' },
        appliedBy: 'staff-1',
        callerRole: 'staff',
      }),
    ).rejects.toThrow(/past the staff limit of 10%.*requires a manager/)
  })

  it('allows a staff caller discounting at or under the configured limit', async () => {
    await seedTaxConfig()
    await seedSalesConfig(10)
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      saleDiscount: { type: 'percent', value: 10, reason: 'loyalty' },
      appliedBy: 'staff-1',
      callerRole: 'staff',
    })
    expect(quote.lines[0].unitPrice).toBe(21600) // 24000 * 0.9
  })

  it('treats a missing config/sales doc as a 0% staff limit — any discount at all requires a manager', async () => {
    await seedTaxConfig()
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    await expect(
      createOrder(db, {
        buyerId: 'buyer1',
        itemIds: ['item1'],
        saleDiscount: { type: 'amount', value: 1, reason: 'rounding' },
        appliedBy: 'staff-1',
        callerRole: 'staff',
      }),
    ).rejects.toThrow(/past the staff limit of 0%/)
  })

  it('allows a manager past the staff limit, with no config/sales doc at all', async () => {
    await seedTaxConfig()
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      saleDiscount: { type: 'percent', value: 50, reason: 'manager comp' },
      appliedBy: 'manager-1',
      callerRole: 'manager',
    })
    expect(quote.lines[0].unitPrice).toBe(12000)
  })

  it('defaults callerRole to the most permissive when omitted — every pre-existing direct call is unaffected', async () => {
    await seedTaxConfig()
    await seedSalesConfig(0)
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      lineOverrides: [{ itemId: 'item1', unitPrice: 1, reason: 'test' }],
      appliedBy: 'staff-1',
      // callerRole omitted entirely
    })
    expect(quote.lines[0].unitPrice).toBe(1)
  })

  it('never restricts an ordinary undiscounted sale for staff, regardless of the configured limit', async () => {
    await seedTaxConfig()
    await seedSalesConfig(0)
    await seedSku()
    await seedItem('item1')
    await seedBuyer('buyer1')

    const quote = await createOrder(db, {
      buyerId: 'buyer1',
      itemIds: ['item1'],
      appliedBy: 'staff-1',
      callerRole: 'staff',
    })
    expect(quote.lines[0].unitPrice).toBe(24000)
  })
})
