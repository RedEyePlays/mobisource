import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createSku, updateSku, deactivateSku, activateSku } from '../src/lib/skus.js'
import { buildImportPlan, commitImportPlan, ImportAbortedError } from '../../scripts/lib/skuImportRun'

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
    expect(result.skuCode).toBe('MS-SCRN-IP14P-A')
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

describe('createSku — grade carries the source', () => {
  it('persists an incell and a soft OLED screen for the same model as separate docs', async () => {
    const aft = { trackingMode: 'bulk', model: 'IP13P' }
    const incell = await createSku(db, basePart({ ...aft, grade: 'INC', expectedResale: 1800 }))
    const oled = await createSku(db, basePart({ ...aft, grade: 'OLED', expectedResale: 4200 }))
    expect(incell.skuCode).toBe('MS-SCRN-IP13P-INC')
    expect(oled.skuCode).toBe('MS-SCRN-IP13P-OLED')

    const incellDoc = (await db.collection('skus').doc(incell.skuCode).get()).data()!
    const oledDoc = (await db.collection('skus').doc(oled.skuCode).get()).data()!
    expect(incellDoc.grade).toBe('INC')
    expect(oledDoc.grade).toBe('OLED')
    expect(incellDoc).not.toHaveProperty('source')
    expect(oledDoc).not.toHaveProperty('source')
    expect((await db.collection('skus').get()).size).toBe(2)
  })

  it('refuses a create that still sends source, writing nothing', async () => {
    await expect(createSku(db, basePart({ grade: 'N', source: 'OEM' }))).rejects.toThrow(/source is no longer part of a SKU/)
    expect((await db.collection('skus').get()).size).toBe(0)
  })

  it('leaves an old five-segment SKU with a source field readable and editable', async () => {
    await db.collection('skus').doc('MS-SCRN-IP14P-N-AFT').set({
      skuCode: 'MS-SCRN-IP14P-N-AFT', kind: 'part', skuNumber: 10050, partType: 'SCRN', model: 'IP14P', grade: 'N',
      source: 'AFT', trackingMode: 'bulk', listPriceRetail: 12000, listPriceTier1: 11000, listPriceTier2: 10500,
      listPriceTier3: 9500, expectedResale: 9000, active: true, quickAdd: false,
    })
    await updateSku(db, { skuCode: 'MS-SCRN-IP14P-N-AFT', listPriceRetail: 12500 })
    const doc = (await db.collection('skus').doc('MS-SCRN-IP14P-N-AFT').get()).data()!
    expect(doc.listPriceRetail).toBe(12500)
    expect(doc.source).toBe('AFT') // never stripped
    // …and an update can't touch it.
    await expect(updateSku(db, { skuCode: 'MS-SCRN-IP14P-N-AFT', source: 'OEM' })).rejects.toThrow(/Unknown field: source/)
    await deactivateSku(db, { skuCode: 'MS-SCRN-IP14P-N-AFT' })
    expect((await db.collection('skus').doc('MS-SCRN-IP14P-N-AFT').get()).data()!.active).toBe(false)
  })
})

describe('createSku — active', () => {
  it('persists a SKU created with active: false as inactive', async () => {
    const result = await createSku(db, basePart({ active: false }))
    expect((await db.collection('skus').doc(result.skuCode).get()).data()!.active).toBe(false)
  })

  it('still creates active when active is omitted, or explicitly true', async () => {
    const a = await createSku(db, basePart())
    const b = await createSku(db, basePart({ grade: 'B', active: true }))
    expect((await db.collection('skus').doc(a.skuCode).get()).data()!.active).toBe(true)
    expect((await db.collection('skus').doc(b.skuCode).get()).data()!.active).toBe(true)
  })

  it('rejects a non-boolean active, writing nothing', async () => {
    for (const active of ['false', 0, 1, 'yes']) {
      await expect(createSku(db, basePart({ active }))).rejects.toThrow(/active must be a boolean/)
    }
    expect((await db.collection('skus').get()).size).toBe(0)
  })
})

describe('importSkus — runner against the emulator', () => {
  const CSV = [
    'skuCode,listPriceRetail,listPriceTier1,listPriceTier2,listPriceTier3,expectedResale',
    'MS-SCRN-IP13P-INC,45.00,40.00,38.00,35.00,18.00',
    'MS-SCRN-IP13P-OLED,,,,,42.00',
  ].join('\n')

  it('imports the same rows twice: creates once, then skips', async () => {
    const first = await commitImportPlan(db, await buildImportPlan(db, CSV))
    expect(first.created.map((r) => r.skuCode)).toEqual(['MS-SCRN-IP13P-INC', 'MS-SCRN-IP13P-OLED'])

    const incell = (await db.collection('skus').doc('MS-SCRN-IP13P-INC').get()).data()!
    const oled = (await db.collection('skus').doc('MS-SCRN-IP13P-OLED').get()).data()!
    expect(incell).toMatchObject({ grade: 'INC', trackingMode: 'bulk', listPriceRetail: 4500, expectedResale: 1800, active: true })
    expect(oled).toMatchObject({ grade: 'OLED', trackingMode: 'bulk', listPriceRetail: 0, expectedResale: 4200, active: false })

    const secondPlan = await buildImportPlan(db, CSV)
    expect(secondPlan.rows.map((r) => r.action)).toEqual(['skip', 'skip'])
    const second = await commitImportPlan(db, secondPlan)
    expect(second.created).toEqual([])
    expect((await db.collection('skus').get()).size).toBe(2)
  })

  it('counts a SKU that appears between plan and commit as skipped, not an error', async () => {
    const plan = await buildImportPlan(db, CSV)
    await createSku(db, basePart({ model: 'IP13P', grade: 'INC', trackingMode: 'bulk' }))
    const result = await commitImportPlan(db, plan)
    expect(result.skipped.map((r) => r.skuCode)).toEqual(['MS-SCRN-IP13P-INC'])
    expect(result.created.map((r) => r.skuCode)).toEqual(['MS-SCRN-IP13P-OLED'])
  })

  it('aborts on any other error, reporting what already landed, with no rollback', async () => {
    const plan = await buildImportPlan(db, CSV)
    // Corrupt row 2 after planning so createSku refuses it mid-run.
    const second = plan.rows[1]
    if (second.action !== 'create') throw new Error('expected a create row')
    ;(second.input as { trackingMode: string }).trackingMode = 'boxed'

    const err = await commitImportPlan(db, plan).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ImportAbortedError)
    expect((err as ImportAbortedError).message).toMatch(/line 3 \(MS-SCRN-IP13P-OLED\): trackingMode/)
    expect((err as ImportAbortedError).created.map((r) => r.skuCode)).toEqual(['MS-SCRN-IP13P-INC'])
    // The first row stays — and a re-run with a good plan skips it and carries on.
    expect((await db.collection('skus').doc('MS-SCRN-IP13P-INC').get()).exists).toBe(true)
    const rerun = await commitImportPlan(db, await buildImportPlan(db, CSV))
    expect(rerun.created.map((r) => r.skuCode)).toEqual(['MS-SCRN-IP13P-OLED'])
  })

  it('a dry run (plan only) writes nothing', async () => {
    const plan = await buildImportPlan(db, CSV)
    expect(plan.rows.map((r) => r.action)).toEqual(['create', 'create'])
    expect((await db.collection('skus').get()).size).toBe(0)
  })
})

describe('activateSku', () => {
  it('refuses while any list price is $0, naming which, and leaves the SKU inactive', async () => {
    const { skuCode } = await createSku(db, basePart({ active: false, listPriceTier1: 0, listPriceTier3: 0 }))
    await expect(activateSku(db, { skuCode })).rejects.toThrow(
      `Can't activate ${skuCode}: listPriceTier1, listPriceTier3 are still $0. Set all four list prices first.`,
    )
    expect((await db.collection('skus').doc(skuCode).get()).data()!.active).toBe(false)
  })

  it('refuses a retail-only SKU — $0 tiers are free wholesale sales', async () => {
    const { skuCode } = await createSku(db, basePart({ active: false, listPriceTier1: 0, listPriceTier2: 0, listPriceTier3: 0 }))
    await expect(activateSku(db, { skuCode })).rejects.toThrow(/listPriceTier1, listPriceTier2, listPriceTier3 are still \$0/)
  })

  it('activates a fully priced SKU, and is a no-op on one already active', async () => {
    const { skuCode } = await createSku(db, basePart({ active: false }))
    await activateSku(db, { skuCode })
    expect((await db.collection('skus').doc(skuCode).get()).data()!.active).toBe(true)
    await expect(activateSku(db, { skuCode })).resolves.toEqual({ skuCode })
  })

  it('brings back a deactivated SKU', async () => {
    const { skuCode } = await createSku(db, basePart())
    await deactivateSku(db, { skuCode })
    await activateSku(db, { skuCode })
    expect((await db.collection('skus').doc(skuCode).get()).data()!.active).toBe(true)
  })

  it('refuses a missing or unknown skuCode', async () => {
    await expect(activateSku(db, {})).rejects.toThrow(/skuCode is required/)
    await expect(activateSku(db, { skuCode: 'MS-NOPE-X-A' })).rejects.toThrow(/not found/)
  })

  it('completes the import workflow: import unpriced, price it, activate it', async () => {
    const csv = 'skuCode,listPriceRetail,expectedResale\nMS-SCRN-IP13P-OLED,79.00,42.00\n'
    await commitImportPlan(db, await buildImportPlan(db, csv))
    const skuCode = 'MS-SCRN-IP13P-OLED'
    expect((await db.collection('skus').doc(skuCode).get()).data()!.active).toBe(false) // retail only → inactive

    await expect(activateSku(db, { skuCode })).rejects.toThrow(/listPriceTier1, listPriceTier2, listPriceTier3 are still \$0/)
    await updateSku(db, { skuCode, listPriceTier1: 7200, listPriceTier2: 6800, listPriceTier3: 6400 })
    await activateSku(db, { skuCode })
    expect((await db.collection('skus').doc(skuCode).get()).data()).toMatchObject({
      active: true, listPriceRetail: 7900, listPriceTier1: 7200, listPriceTier2: 6800, listPriceTier3: 6400,
    })
  })
})
