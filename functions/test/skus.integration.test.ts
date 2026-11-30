import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createSku, updateSku, deactivateSku } from '../src/lib/skus.js'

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

function basePart(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  }
}

function baseAccessory(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'accessory',
    category: 'CABL',
    brand: 'NEXOM',
    variant: 'USBC1M',
    displayName: 'USB-C cable, 1m',
    trackingMode: 'bulk',
    listPriceRetail: 1500,
    listPriceTier1: 1400,
    listPriceTier2: 1300,
    listPriceTier3: 1200,
    ...overrides,
  }
}

describe('createSku — part', () => {
  it('generates the part code and assigns a number starting at 10001', async () => {
    const result = await createSku(db, basePart())
    expect(result.skuCode).toBe('MS-SCRN-IP14P-A-PULL')
    expect(result.skuNumber).toBe(10001)

    const doc = (await db.collection('skus').doc(result.skuCode).get()).data()!
    expect(doc.kind).toBe('part')
    expect(doc.skuNumber).toBe(10001)
    expect(doc.active).toBe(true)
    expect(doc.quickAdd).toBe(false)
  })

  it('gives sequential numbers to SKUs created one after another', async () => {
    const a = await createSku(db, basePart())
    const b = await createSku(db, basePart({ grade: 'B' }))
    expect(b.skuNumber).toBe(a.skuNumber + 1)
  })

  it('rejects a duplicate skuCode', async () => {
    await createSku(db, basePart())
    await expect(createSku(db, basePart())).rejects.toThrow(/already exists/)
  })

  it('rejects a bad part code (unknown partType)', async () => {
    await expect(createSku(db, basePart({ partType: 'WIDGET' }))).rejects.toThrow(/Unknown partType/)
  })

  it('rejects displayName/barcode/brand on a part SKU', async () => {
    await expect(createSku(db, basePart({ displayName: 'nope' }))).rejects.toThrow(/only apply to an accessory/)
  })
})

describe('createSku — accessory', () => {
  it('generates the accessory code, requires no expectedResale/grade/source, and defaults to bulk', async () => {
    const result = await createSku(db, baseAccessory())
    expect(result.skuCode).toBe('MS-ACC-CABL-NEXOM-USBC1M')

    const doc = (await db.collection('skus').doc(result.skuCode).get()).data()!
    expect(doc.kind).toBe('accessory')
    expect(doc.displayName).toBe('USB-C cable, 1m')
    expect(doc).not.toHaveProperty('expectedResale')
    expect(doc).not.toHaveProperty('partType')
    expect(doc).not.toHaveProperty('grade')
  })

  it('rejects a bad category/brand/variant', async () => {
    await expect(createSku(db, baseAccessory({ category: 'WIDGET' }))).rejects.toThrow(/Unknown accessory category/)
    await expect(createSku(db, baseAccessory({ brand: 'nexom' }))).rejects.toThrow(/Invalid brand code/)
    await expect(createSku(db, baseAccessory({ variant: 'usbc-1m' }))).rejects.toThrow(/Invalid variant code/)
  })

  it('requires a displayName', async () => {
    await expect(createSku(db, baseAccessory({ displayName: '' }))).rejects.toThrow(/displayName is required/)
  })

  it('rejects expectedResale on an accessory', async () => {
    await expect(createSku(db, baseAccessory({ expectedResale: 500 }))).rejects.toThrow(/expectedResale only applies to a part/)
  })

  it('rejects a non-bulk trackingMode for an accessory', async () => {
    await expect(createSku(db, baseAccessory({ trackingMode: 'serialized' }))).rejects.toThrow(/always bulk-tracked/)
  })

  it('creates with a valid barcode, reserving it in the index', async () => {
    const result = await createSku(db, baseAccessory({ barcode: '012345678905' }))
    const indexDoc = await db.collection('skuBarcodeIndex').doc('012345678905').get()
    expect(indexDoc.exists).toBe(true)
    expect(indexDoc.data()!.skuCode).toBe(result.skuCode)
  })

  it('rejects a barcode under 8 digits', async () => {
    await expect(createSku(db, baseAccessory({ barcode: '1234567' }))).rejects.toThrow(/at least 8 digits/)
  })

  it('rejects a duplicate barcode across two different SKUs', async () => {
    await createSku(db, baseAccessory({ barcode: '012345678905' }))
    await expect(
      createSku(db, baseAccessory({ variant: 'USBC2M', barcode: '012345678905' })),
    ).rejects.toThrow(/already assigned/)
  })

  it('allows the same barcode after the old SKU frees it (via updateSku)', async () => {
    const first = await createSku(db, baseAccessory({ barcode: '012345678905' }))
    await updateSku(db, { skuCode: first.skuCode, barcode: null })

    const second = await createSku(db, baseAccessory({ variant: 'USBC2M', barcode: '012345678905' }))
    expect(second.skuCode).toBeTruthy()
    const indexDoc = await db.collection('skuBarcodeIndex').doc('012345678905').get()
    expect(indexDoc.data()!.skuCode).toBe(second.skuCode)
  })
})

describe('updateSku', () => {
  it('updates prices on a part SKU', async () => {
    const created = await createSku(db, basePart())
    await updateSku(db, { skuCode: created.skuCode, listPriceRetail: 27000 })
    const doc = (await db.collection('skus').doc(created.skuCode).get()).data()!
    expect(doc.listPriceRetail).toBe(27000)
  })

  it('rejects changing an identity field', async () => {
    const created = await createSku(db, basePart())
    await expect(updateSku(db, { skuCode: created.skuCode, model: 'IP15' })).rejects.toThrow(/immutable/)
    await expect(updateSku(db, { skuCode: created.skuCode, kind: 'accessory' })).rejects.toThrow(/immutable/)
  })

  it('rejects changing active directly', async () => {
    const created = await createSku(db, basePart())
    await expect(updateSku(db, { skuCode: created.skuCode, active: false })).rejects.toThrow(/deactivateSku/)
  })

  it('moves a barcode to a new value, freeing the old one', async () => {
    const created = await createSku(db, baseAccessory({ barcode: '012345678905' }))
    await updateSku(db, { skuCode: created.skuCode, barcode: '099999999999' })

    expect((await db.collection('skuBarcodeIndex').doc('012345678905').get()).exists).toBe(false)
    const newIndex = await db.collection('skuBarcodeIndex').doc('099999999999').get()
    expect(newIndex.data()!.skuCode).toBe(created.skuCode)
  })

  it('rejects moving a barcode onto one another SKU already has', async () => {
    await createSku(db, baseAccessory({ barcode: '012345678905' }))
    const second = await createSku(db, baseAccessory({ variant: 'USBC2M', barcode: '099999999999' }))
    await expect(updateSku(db, { skuCode: second.skuCode, barcode: '012345678905' })).rejects.toThrow(/already assigned/)
  })

  it('rejects expectedResale on an accessory and displayName/barcode on a part', async () => {
    const part = await createSku(db, basePart())
    const accessory = await createSku(db, baseAccessory())
    await expect(updateSku(db, { skuCode: accessory.skuCode, expectedResale: 100 })).rejects.toThrow(
      /expectedResale only applies/,
    )
    await expect(updateSku(db, { skuCode: part.skuCode, displayName: 'nope' })).rejects.toThrow(
      /displayName.*only apply/,
    )
  })

  it('rejects an empty update', async () => {
    const created = await createSku(db, basePart())
    await expect(updateSku(db, { skuCode: created.skuCode })).rejects.toThrow(/No fields to update/)
  })

  it('flags quickAdd', async () => {
    const created = await createSku(db, basePart())
    await updateSku(db, { skuCode: created.skuCode, quickAdd: true })
    const doc = (await db.collection('skus').doc(created.skuCode).get()).data()!
    expect(doc.quickAdd).toBe(true)
  })
})

describe('deactivateSku', () => {
  it('flips active to false', async () => {
    const created = await createSku(db, basePart())
    await deactivateSku(db, { skuCode: created.skuCode })
    const doc = (await db.collection('skus').doc(created.skuCode).get()).data()!
    expect(doc.active).toBe(false)
  })

  it('rejects an unknown skuCode', async () => {
    await expect(deactivateSku(db, { skuCode: 'MS-NOPE-X-A-PULL' })).rejects.toThrow(/not found/)
  })
})
