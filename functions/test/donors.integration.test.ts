import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { intakeDonor } from '../src/lib/intakeDonor.js'
import { createSupplier } from '../src/lib/suppliers.js'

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

function baseIntake(overrides: Record<string, unknown> = {}) {
  return {
    model: 'IP14P',
    imei: '011112223334445',
    imeiBlankReason: '',
    purchaseCost: 40000,
    purchaseCurrency: 'CAD',
    fxRateUsed: null,
    source: 'local',
    condition: 'A',
    notes: '',
    ...overrides,
  }
}

describe('intakeDonor', () => {
  it('snapshots the supplier name into supplierRef, sets batchId to \'\'', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const result = await intakeDonor(db, baseIntake({ supplierId }))

    const donor = (await db.collection('donors').doc(result.donorId).get()).data()!
    expect(donor.supplierId).toBe(supplierId)
    expect(donor.supplierRef).toBe('Ali Wholesale')
    expect(donor.batchId).toBe('')
  })

  it('renaming the supplier later does not change an already-intaken donor\'s supplierRef', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const result = await intakeDonor(db, baseIntake({ supplierId }))

    const { updateSupplier } = await import('../src/lib/suppliers.js')
    await updateSupplier(db, { supplierId, name: 'Ali Imports' })

    const donor = (await db.collection('donors').doc(result.donorId).get()).data()!
    expect(donor.supplierRef).toBe('Ali Wholesale')
  })

  it('a walk-in with no supplier writes supplierId/supplierRef/batchId all as \'\', plus its receive ledger row', async () => {
    const result = await intakeDonor(db, baseIntake({ supplierId: undefined }))

    const donor = (await db.collection('donors').doc(result.donorId).get()).data()!
    expect(donor.supplierId).toBe('')
    expect(donor.supplierRef).toBe('')
    expect(donor.batchId).toBe('')

    const movements = await db.collection('stockMovements').where('itemId', '==', result.donorId).get()
    expect(movements.size).toBe(1)
    expect(movements.docs[0].data().type).toBe('receive')
  })

  it('an empty-string supplierId is the same as missing — walk-in', async () => {
    const result = await intakeDonor(db, baseIntake({ supplierId: '' }))
    const donor = (await db.collection('donors').doc(result.donorId).get()).data()!
    expect(donor.supplierId).toBe('')
    expect(donor.supplierRef).toBe('')
  })

  it('still rejects a non-string supplierId', async () => {
    await expect(intakeDonor(db, baseIntake({ supplierId: 12345 }))).rejects.toThrow(/supplierId/)
  })

  it('rejects a supplierId that does not exist', async () => {
    await expect(intakeDonor(db, baseIntake({ supplierId: 'nope' }))).rejects.toThrow(/Supplier not found/)
  })

  it('rejects an inactive supplier', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const { updateSupplier } = await import('../src/lib/suppliers.js')
    await updateSupplier(db, { supplierId, active: false })

    await expect(intakeDonor(db, baseIntake({ supplierId }))).rejects.toThrow(/inactive/)
  })

  it('writes a receive stockMovement matching purchaseCost', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const result = await intakeDonor(db, baseIntake({ supplierId, purchaseCost: 12345 }))

    const movements = await db.collection('stockMovements').where('itemId', '==', result.donorId).get()
    expect(movements.size).toBe(1)
    expect(movements.docs[0].data().unitCost).toBe(12345)
    expect(movements.docs[0].data().type).toBe('receive')
  })

  it('warns, does not block, on an IMEI matching an existing intact donor', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await intakeDonor(db, baseIntake({ supplierId, imei: '011112223334445' }))

    const result = await intakeDonor(db, baseIntake({ supplierId, imei: '011112223334445' }))
    expect(result.warning).toMatch(/already exists/)
  })
})
