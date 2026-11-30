import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { receivePhoneBatch, MAX_PHONES_PER_BATCH } from '../src/lib/receivePhoneBatch.js'
import { createSupplier, updateSupplier } from '../src/lib/suppliers.js'
import { intakeDonor } from '../src/lib/intakeDonor.js'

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

async function seedSupplier(overrides: Record<string, unknown> = {}) {
  const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong', ...overrides })
  return supplierId
}

let nextImei = 0

function phone(overrides: Record<string, unknown> = {}) {
  return {
    model: 'IP14P',
    imei: `0111122233${String(nextImei++).padStart(5, '0')}`,
    imeiBlankReason: '',
    condition: 'A',
    notes: '',
    ...overrides,
  }
}

function baseBatch(supplierId: string, overrides: Record<string, unknown> = {}) {
  return {
    supplierId,
    purchaseDate: '2026-08-15',
    currency: 'CAD',
    fxRate: null,
    totalPaidCents: 100000,
    source: 'local',
    notes: '',
    phones: [phone(), phone(), phone()],
    ...overrides,
  }
}

async function countDocs(collection: string) {
  const snap = await db.collection(collection).get()
  return snap.size
}

describe('receivePhoneBatch', () => {
  it('writes the batch, N donors with supplierId/batchId, and N receive movements matching each donor cost', async () => {
    const supplierId = await seedSupplier()
    const result = await receivePhoneBatch(db, baseBatch(supplierId))

    expect(result.donorIds).toHaveLength(3)
    expect(result.phoneCostsCAD.reduce((a, b) => a + b, 0)).toBe(100000)

    const batchDoc = (await db.collection('phoneBatches').doc(result.batchId).get()).data()!
    expect(batchDoc.phoneCount).toBe(3)
    const batchCosts = (await db.collection('phoneBatchCosts').doc(result.batchId).get()).data()!
    expect(batchCosts.totalCAD).toBe(100000)
    expect(batchCosts.totalPaid).toBe(100000)
    expect(batchDoc.supplierId).toBe(supplierId)
    expect(batchDoc.supplierName).toBe('Ali Wholesale')
    expect(batchDoc.donorIds).toEqual(result.donorIds)

    for (const [i, donorId] of result.donorIds.entries()) {
      const donor = (await db.collection('donors').doc(donorId).get()).data()!
      expect(donor.supplierId).toBe(supplierId)
      expect(donor.batchId).toBe(result.batchId)
      const donorCosts = (await db.collection('donorCosts').doc(donorId).get()).data()!
      expect(donorCosts.purchaseCost).toBe(result.phoneCostsCAD[i])
      expect(donor.status).toBe('intact')

      const movements = await db.collection('stockMovements').where('itemId', '==', donorId).get()
      expect(movements.size).toBe(1)
      expect(movements.docs[0].data().unitCost).toBe(result.phoneCostsCAD[i])
      expect(movements.docs[0].data().type).toBe('receive')
    }
  })

  it('stores the purchase date as entered, not today', async () => {
    const supplierId = await seedSupplier()
    const result = await receivePhoneBatch(db, baseBatch(supplierId, { purchaseDate: '2026-01-05' }))
    const batchDoc = (await db.collection('phoneBatches').doc(result.batchId).get()).data()!
    expect(batchDoc.purchaseDate.toDate().toISOString()).toBe('2026-01-05T00:00:00.000Z')
    const donor = (await db.collection('donors').doc(result.donorIds[0]).get()).data()!
    expect(donor.purchaseDate.toDate().toISOString()).toBe('2026-01-05T00:00:00.000Z')
  })

  it('rejects a nonexistent calendar date', async () => {
    const supplierId = await seedSupplier()
    await expect(receivePhoneBatch(db, baseBatch(supplierId, { purchaseDate: '2026-02-30' }))).rejects.toThrow(
      /not a valid calendar date/,
    )
  })

  it('rejects a malformed date', async () => {
    const supplierId = await seedSupplier()
    await expect(receivePhoneBatch(db, baseBatch(supplierId, { purchaseDate: '13/7' }))).rejects.toThrow(
      /YYYY-MM-DD/,
    )
  })

  it('converts a USD batch so donors sum to exactly the converted CAD total', async () => {
    const supplierId = await seedSupplier()
    const result = await receivePhoneBatch(
      db,
      baseBatch(supplierId, {
        currency: 'USD',
        fxRate: 1.38,
        totalPaidCents: 100000,
        phones: [phone(), phone(), phone()],
      }),
    )
    expect(result.phoneCostsCAD.reduce((a, b) => a + b, 0)).toBe(138000)

    const batchCosts = (await db.collection('phoneBatchCosts').doc(result.batchId).get()).data()!
    expect(batchCosts.totalCAD).toBe(138000)
    expect(batchCosts.totalPaid).toBe(100000)
    expect(batchCosts.fxRate).toBe(1.38)
  })

  it('rejects duplicate IMEIs within the same batch, naming both phone numbers', async () => {
    const supplierId = await seedSupplier()
    await expect(
      receivePhoneBatch(
        db,
        baseBatch(supplierId, {
          phones: [phone({ imei: '111111111111111' }), phone(), phone({ imei: '111111111111111' })],
        }),
      ),
    ).rejects.toThrow(/phone 1 and phone 3/)
  })

  it('warns, does not block, when an IMEI matches an existing intact donor', async () => {
    const supplierId = await seedSupplier()
    await intakeDonor(db, {
      model: 'IP14P',
      imei: '999999999999999',
      imeiBlankReason: '',
      purchaseCost: 10000,
      purchaseCurrency: 'CAD',
      fxRateUsed: null,
      source: 'local',
      condition: 'A',
      notes: '',
      supplierId,
    })

    const result = await receivePhoneBatch(
      db,
      baseBatch(supplierId, { phones: [phone({ imei: '999999999999999' })] }),
    )
    expect(result.imeiWarnings).toHaveLength(1)
    expect(result.imeiWarnings[0]).toMatch(/999999999999999/)
    // Warn, don't block — the batch still commits.
    expect(result.donorIds).toHaveLength(1)
  })

  it('chunks the IMEI lookup past 30 phones', async () => {
    const supplierId = await seedSupplier()
    const phones = Array.from({ length: 35 }, (_, i) => phone({ imei: `20000000000${String(i).padStart(4, '0')}` }))
    const result = await receivePhoneBatch(db, baseBatch(supplierId, { phones, totalPaidCents: 350000 }))
    expect(result.donorIds).toHaveLength(35)
    expect(result.imeiWarnings).toHaveLength(0)
  })

  it('rejects a missing supplier', async () => {
    await expect(receivePhoneBatch(db, baseBatch('nope'))).rejects.toThrow(/Supplier not found/)
    expect(await countDocs('phoneBatches')).toBe(0)
    expect(await countDocs('donors')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('still rejects a batch with no supplierId — a deal always has a counterparty', async () => {
    await expect(receivePhoneBatch(db, baseBatch(''))).rejects.toThrow(/supplierId/)
    expect(await countDocs('phoneBatches')).toBe(0)
  })

  it('rejects an inactive supplier, and writes nothing', async () => {
    const supplierId = await seedSupplier()
    await updateSupplier(db, { supplierId, active: false })

    await expect(receivePhoneBatch(db, baseBatch(supplierId))).rejects.toThrow(/inactive/)
    expect(await countDocs('phoneBatches')).toBe(0)
    expect(await countDocs('donors')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('rejects priced phones that do not add up, and writes nothing', async () => {
    const supplierId = await seedSupplier()
    await expect(
      receivePhoneBatch(
        db,
        baseBatch(supplierId, {
          totalPaidCents: 60000,
          phones: [phone({ priceCents: 20000 }), phone({ priceCents: 25000 }), phone({ priceCents: 14900 })],
        }),
      ),
    ).rejects.toThrow(/short/)
    expect(await countDocs('phoneBatches')).toBe(0)
    expect(await countDocs('donors')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('rejects an empty batch', async () => {
    const supplierId = await seedSupplier()
    await expect(receivePhoneBatch(db, baseBatch(supplierId, { phones: [] }))).rejects.toThrow(/non-empty/)
  })

  it('rejects one phone over the cap', async () => {
    const supplierId = await seedSupplier()
    const phones = Array.from({ length: MAX_PHONES_PER_BATCH + 1 }, () => phone())
    await expect(receivePhoneBatch(db, baseBatch(supplierId, { phones, totalPaidCents: 100 }))).rejects.toThrow(
      new RegExp(`at most ${MAX_PHONES_PER_BATCH}`),
    )
  })

  it('accepts exactly the cap', async () => {
    const supplierId = await seedSupplier()
    const phones = Array.from({ length: MAX_PHONES_PER_BATCH }, () => phone())
    const result = await receivePhoneBatch(db, baseBatch(supplierId, { phones, totalPaidCents: MAX_PHONES_PER_BATCH }))
    expect(result.donorIds).toHaveLength(MAX_PHONES_PER_BATCH)
  })

  it('handles a free-phones ($0) batch', async () => {
    const supplierId = await seedSupplier()
    const result = await receivePhoneBatch(db, baseBatch(supplierId, { totalPaidCents: 0 }))
    expect(result.phoneCostsCAD).toEqual([0, 0, 0])
  })

  it('handles a single-phone batch', async () => {
    const supplierId = await seedSupplier()
    const result = await receivePhoneBatch(
      db,
      baseBatch(supplierId, { phones: [phone()], totalPaidCents: 40000 }),
    )
    expect(result.phoneCostsCAD).toEqual([40000])
  })

  it('requires an imeiBlankReason when imei is blank', async () => {
    const supplierId = await seedSupplier()
    await expect(
      receivePhoneBatch(db, baseBatch(supplierId, { phones: [phone({ imei: '', imeiBlankReason: '' })] })),
    ).rejects.toThrow(/imeiBlankReason/)
  })
})
