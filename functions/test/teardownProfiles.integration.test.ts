import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  createTeardownProfile,
  updateTeardownProfile,
  deleteTeardownProfile,
} from '../src/lib/teardownProfiles.js'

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

async function seedSku(skuCode: string) {
  await db.collection('skus').doc(skuCode).set({
    skuCode,
    partType: 'SCRN',
    model: 'IP14P',
    grade: 'A',
    source: 'PULL',
    trackingMode: 'serialized',
    listPriceRetail: 22000,
    listPriceTier1: 20000,
    listPriceTier2: 18000,
    listPriceTier3: 16000,
    expectedResale: 15000,
    active: true,
  })
}

describe('createTeardownProfile', () => {
  it('creates a profile with a derived profileId', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    const result = await createTeardownProfile(db, {
      model: 'IP14P',
      donorGrade: 'AB',
      expectedParts: ['MS-SCRN-IP14P-A-PULL'],
    })

    expect(result.profileId).toBe('IP14P-AB')
    const doc = (await db.collection('teardownProfiles').doc('IP14P-AB').get()).data()!
    expect(doc.model).toBe('IP14P')
    expect(doc.donorGrade).toBe('AB')
    expect(doc.expectedParts).toEqual(['MS-SCRN-IP14P-A-PULL'])
  })

  it('rejects an invalid model code', async () => {
    await expect(
      createTeardownProfile(db, { model: 'ip14p', donorGrade: 'AB', expectedParts: ['x'] }),
    ).rejects.toThrow(/model/)
  })

  it('rejects an invalid donorGrade', async () => {
    await expect(
      createTeardownProfile(db, { model: 'IP14P', donorGrade: 'A', expectedParts: ['x'] }),
    ).rejects.toThrow(/donorGrade/)
  })

  it('rejects an empty expectedParts array', async () => {
    await expect(
      createTeardownProfile(db, { model: 'IP14P', donorGrade: 'AB', expectedParts: [] }),
    ).rejects.toThrow(/expectedParts/)
  })

  it('rejects a duplicate skuCode within expectedParts', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    await expect(
      createTeardownProfile(db, {
        model: 'IP14P',
        donorGrade: 'AB',
        expectedParts: ['MS-SCRN-IP14P-A-PULL', 'MS-SCRN-IP14P-A-PULL'],
      }),
    ).rejects.toThrow(/Duplicate/)
  })

  it('rejects a blank skuCode', async () => {
    await expect(
      createTeardownProfile(db, { model: 'IP14P', donorGrade: 'AB', expectedParts: ['  '] }),
    ).rejects.toThrow(/skuCode/)
  })

  it('rejects a skuCode that does not exist', async () => {
    await expect(
      createTeardownProfile(db, {
        model: 'IP14P',
        donorGrade: 'AB',
        expectedParts: ['MS-NOPE-IP14P-A-PULL'],
      }),
    ).rejects.toThrow(/Unknown skuCode/)
  })

  it('rejects creating a profile that already exists', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    const input = { model: 'IP14P', donorGrade: 'AB' as const, expectedParts: ['MS-SCRN-IP14P-A-PULL'] }
    await createTeardownProfile(db, input)
    await expect(createTeardownProfile(db, input)).rejects.toThrow(/already exists/)
  })
})

describe('updateTeardownProfile', () => {
  it('replaces expectedParts', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    await seedSku('MS-LOGIC-IP14P-A-PULL')
    await createTeardownProfile(db, {
      model: 'IP14P',
      donorGrade: 'AB',
      expectedParts: ['MS-SCRN-IP14P-A-PULL'],
    })

    await updateTeardownProfile(db, {
      profileId: 'IP14P-AB',
      expectedParts: ['MS-LOGIC-IP14P-A-PULL'],
    })

    const doc = (await db.collection('teardownProfiles').doc('IP14P-AB').get()).data()!
    expect(doc.expectedParts).toEqual(['MS-LOGIC-IP14P-A-PULL'])
    // model/donorGrade are untouched — identity fields, not editable here.
    expect(doc.model).toBe('IP14P')
    expect(doc.donorGrade).toBe('AB')
  })

  it('rejects updating a profile that does not exist', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    await expect(
      updateTeardownProfile(db, { profileId: 'IP14P-AB', expectedParts: ['MS-SCRN-IP14P-A-PULL'] }),
    ).rejects.toThrow(/not found/)
  })

  it('rejects a missing profileId', async () => {
    await expect(updateTeardownProfile(db, { expectedParts: ['x'] })).rejects.toThrow(/profileId/)
  })
})

describe('deleteTeardownProfile', () => {
  it('deletes an existing profile', async () => {
    await seedSku('MS-SCRN-IP14P-A-PULL')
    await createTeardownProfile(db, {
      model: 'IP14P',
      donorGrade: 'AB',
      expectedParts: ['MS-SCRN-IP14P-A-PULL'],
    })

    await deleteTeardownProfile(db, { profileId: 'IP14P-AB' })

    const doc = await db.collection('teardownProfiles').doc('IP14P-AB').get()
    expect(doc.exists).toBe(false)
  })

  it('rejects deleting a profile that does not exist', async () => {
    await expect(deleteTeardownProfile(db, { profileId: 'IP14P-AB' })).rejects.toThrow(/not found/)
  })

  it('rejects a missing profileId', async () => {
    await expect(deleteTeardownProfile(db, {})).rejects.toThrow(/profileId/)
  })
})

describe('accessory SKUs never enter a teardown profile', () => {
  it('rejects an accessory skuCode in expectedParts', async () => {
    await db.collection('skus').doc('MS-ACC-CABL-NEXOM-USBC1M').set({
      skuCode: 'MS-ACC-CABL-NEXOM-USBC1M',
      kind: 'accessory',
      skuNumber: 10001,
      brand: 'NEXOM',
      displayName: 'USB-C cable, 1m',
      category: 'CABL',
      variant: 'USBC1M',
      barcode: null,
      trackingMode: 'bulk',
      listPriceRetail: 1500,
      listPriceTier1: 1400,
      listPriceTier2: 1300,
      listPriceTier3: 1200,
      active: true,
      quickAdd: false,
    })
    await seedSku('MS-SCRN-IP14P-A-PULL')

    await expect(
      createTeardownProfile(db, {
        model: 'IP14P',
        donorGrade: 'AB',
        expectedParts: ['MS-SCRN-IP14P-A-PULL', 'MS-ACC-CABL-NEXOM-USBC1M'],
      }),
    ).rejects.toThrow(/Accessory SKU/)

    expect((await db.collection('teardownProfiles').doc('IP14P-AB').get()).exists).toBe(false)
  })
})
