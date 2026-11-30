import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createSku } from '../src/lib/skus.js'
import { assignSkuNumbers } from '../src/lib/assignSkuNumbers.js'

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

// Seeds a SKU the way a doc from before skuNumber existed would look —
// directly, not through createSku, which always assigns one.
async function seedOldSku(skuCode: string, overrides: Record<string, unknown> = {}) {
  await db.collection('skus').doc(skuCode).set({
    skuCode,
    partType: 'SCRN',
    model: 'IP14P',
    grade: 'A',
    source: 'PULL',
    trackingMode: 'serialized',
    listPriceRetail: 26000,
    listPriceTier1: 24000,
    listPriceTier2: 22500,
    listPriceTier3: 21000,
    expectedResale: 22000,
    active: true,
    ...overrides,
  })
}

describe('assignSkuNumbers', () => {
  it('numbers every existing SKU exactly once, in skuCode order, starting at 10001', async () => {
    await seedOldSku('MS-SCRN-IP14P-A-PULL')
    await seedOldSku('MS-BATT-IP14P-N-AFT')
    await seedOldSku('MS-CAMR-IP14P-A-PULL')

    const result = await assignSkuNumbers(db)
    expect(result.assigned).toBe(3)

    const snap = await db.collection('skus').orderBy('skuCode').get()
    const numbers = snap.docs.map((d) => d.data().skuNumber)
    // skuCode order: BATT, CAMR, SCRN
    expect(numbers).toEqual([10001, 10002, 10003])
  })

  it('is a no-op the second time it runs', async () => {
    await seedOldSku('MS-SCRN-IP14P-A-PULL')
    await seedOldSku('MS-BATT-IP14P-N-AFT')

    const first = await assignSkuNumbers(db)
    expect(first.assigned).toBe(2)

    const numbersAfterFirst = (await db.collection('skus').orderBy('skuCode').get()).docs.map((d) => d.data().skuNumber)

    const second = await assignSkuNumbers(db)
    expect(second.assigned).toBe(0)

    const numbersAfterSecond = (await db.collection('skus').orderBy('skuCode').get()).docs.map((d) => d.data().skuNumber)
    expect(numbersAfterSecond).toEqual(numbersAfterFirst)
  })

  it('leaves the counter so the next createSku continues after the highest number assigned', async () => {
    await seedOldSku('MS-SCRN-IP14P-A-PULL')
    await seedOldSku('MS-BATT-IP14P-N-AFT')
    await assignSkuNumbers(db) // assigns 10001, 10002

    const created = await createSku(db, {
      partType: 'CAMR',
      model: 'IP14P',
      grade: 'A',
      source: 'PULL',
      trackingMode: 'serialized',
      listPriceRetail: 10000,
      listPriceTier1: 9000,
      listPriceTier2: 8000,
      listPriceTier3: 7000,
      expectedResale: 8000,
    })
    expect(created.skuNumber).toBe(10003)
  })

  it('leaves an already-numbered SKU (created after this feature shipped) untouched', async () => {
    const created = await createSku(db, {
      partType: 'SCRN',
      model: 'IP14P',
      grade: 'A',
      source: 'PULL',
      trackingMode: 'serialized',
      listPriceRetail: 26000,
      listPriceTier1: 24000,
      listPriceTier2: 22500,
      listPriceTier3: 21000,
      expectedResale: 22000,
    })
    await seedOldSku('MS-BATT-IP14P-N-AFT') // the only one actually missing a number

    const result = await assignSkuNumbers(db)
    expect(result.assigned).toBe(1)

    const stillOriginal = (await db.collection('skus').doc(created.skuCode).get()).data()!
    expect(stillOriginal.skuNumber).toBe(created.skuNumber)
  })

  it('does nothing when every SKU already has a number', async () => {
    await createSku(db, {
      partType: 'SCRN',
      model: 'IP14P',
      grade: 'A',
      source: 'PULL',
      trackingMode: 'serialized',
      listPriceRetail: 26000,
      listPriceTier1: 24000,
      listPriceTier2: 22500,
      listPriceTier3: 21000,
      expectedResale: 22000,
    })

    const result = await assignSkuNumbers(db)
    expect(result.assigned).toBe(0)
  })

  it('does nothing against an empty catalog', async () => {
    const result = await assignSkuNumbers(db)
    expect(result.assigned).toBe(0)
  })
})
