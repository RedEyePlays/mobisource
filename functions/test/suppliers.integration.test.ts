import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createSupplier, updateSupplier } from '../src/lib/suppliers.js'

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

describe('createSupplier', () => {
  it('creates a supplier, active by default', async () => {
    const result = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const doc = (await db.collection('suppliers').doc(result.supplierId).get()).data()!
    expect(doc.name).toBe('Ali Wholesale')
    expect(doc.country).toBe('Hong Kong')
    expect(doc.active).toBe(true)
    expect(doc.contact).toEqual({})
    expect(doc.notes).toBe('')
  })

  it('writes the name index doc', async () => {
    const result = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    const indexDoc = await db.collection('supplierNamesIndex').doc('ali wholesale').get()
    expect(indexDoc.exists).toBe(true)
    expect(indexDoc.data()!.supplierId).toBe(result.supplierId)
  })

  it('rejects a duplicate name differing only in case and whitespace', async () => {
    await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await expect(createSupplier(db, { name: '  ali   wholesale ', country: 'China' })).rejects.toThrow(
      /already exists/,
    )
  })

  it('allows two genuinely different names', async () => {
    await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await expect(createSupplier(db, { name: 'Bob Wholesale', country: 'China' })).resolves.toBeDefined()
  })

  it('rejects a missing name', async () => {
    await expect(createSupplier(db, { country: 'Hong Kong' })).rejects.toThrow(/name/)
  })

  it('rejects a missing country', async () => {
    await expect(createSupplier(db, { name: 'Ali Wholesale' })).rejects.toThrow(/country/)
  })
})

describe('updateSupplier', () => {
  it('updates fields', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await updateSupplier(db, { supplierId, notes: 'Good communicator', contact: { email: 'ali@example.com' } })
    const doc = (await db.collection('suppliers').doc(supplierId).get()).data()!
    expect(doc.notes).toBe('Good communicator')
    expect(doc.contact).toEqual({ email: 'ali@example.com' })
  })

  it('deactivates a supplier', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await updateSupplier(db, { supplierId, active: false })
    const doc = (await db.collection('suppliers').doc(supplierId).get()).data()!
    expect(doc.active).toBe(false)
  })

  it('allows keeping your own name with different casing', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await expect(updateSupplier(db, { supplierId, name: 'ALI WHOLESALE' })).resolves.toBeDefined()
    const doc = (await db.collection('suppliers').doc(supplierId).get()).data()!
    expect(doc.name).toBe('ALI WHOLESALE')
  })

  it('rejects renaming onto another supplier\'s name', async () => {
    const ali = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await createSupplier(db, { name: 'Bob Wholesale', country: 'China' })
    await expect(updateSupplier(db, { supplierId: ali.supplierId, name: 'Bob Wholesale' })).rejects.toThrow(
      /already exists/,
    )
  })

  it('moves the name index when actually renaming', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await updateSupplier(db, { supplierId, name: 'Ali Imports' })

    const oldIndex = await db.collection('supplierNamesIndex').doc('ali wholesale').get()
    const newIndex = await db.collection('supplierNamesIndex').doc('ali imports').get()
    expect(oldIndex.exists).toBe(false)
    expect(newIndex.exists).toBe(true)
    expect(newIndex.data()!.supplierId).toBe(supplierId)
  })

  it('rejects updating a supplier that does not exist', async () => {
    await expect(updateSupplier(db, { supplierId: 'nope', notes: 'x' })).rejects.toThrow(/not found/)
  })

  it('rejects a missing supplierId', async () => {
    await expect(updateSupplier(db, { notes: 'x' })).rejects.toThrow(/supplierId/)
  })

  it('rejects an unknown field', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await expect(updateSupplier(db, { supplierId, bogus: 'x' } as never)).rejects.toThrow(/Unknown field/)
  })

  it('an inactive supplier stays readable', async () => {
    const { supplierId } = await createSupplier(db, { name: 'Ali Wholesale', country: 'Hong Kong' })
    await updateSupplier(db, { supplierId, active: false })
    const doc = await db.collection('suppliers').doc(supplierId).get()
    expect(doc.exists).toBe(true)
    expect(doc.data()!.active).toBe(false)
  })
})
