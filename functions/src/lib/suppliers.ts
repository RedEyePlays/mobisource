import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { normalizeSupplierName } from './normalizeSupplierName.js'
import { validateSupplierFields } from './validateSupplier.js'
import type { SupplierFieldsInput } from './validateSupplier.js'
import type { Supplier } from './types.js'

const ALLOWED_UPDATE_FIELDS = ['name', 'country', 'contact', 'notes', 'active']

export interface CreateSupplierInput extends SupplierFieldsInput {}

export interface UpdateSupplierInput extends SupplierFieldsInput {
  supplierId?: unknown
}

/**
 * Creates a supplier, per docs/SCHEMA.md §19. Name uniqueness (ignoring
 * case and extra whitespace) is enforced by writing a
 * `supplierNamesIndex/{normalizedName}` doc inside the same transaction
 * as the supplier itself — not a check-then-write, which two concurrent
 * tabs could both pass before either writes.
 */
export async function createSupplier(db: Firestore, input: CreateSupplierInput): Promise<{ supplierId: string }> {
  validateSupplierFields(input, { requireAll: true })

  const name = (input.name as string).trim()
  const nameKey = normalizeSupplierName(name)
  const ref = db.collection('suppliers').doc()
  const nameIndexRef = db.collection('supplierNamesIndex').doc(nameKey)

  await db.runTransaction(async (tx) => {
    const existing = await tx.get(nameIndexRef)
    if (existing.exists) {
      throw new Error(`A supplier named "${name}" already exists.`)
    }

    const supplier: WithFieldValue<Supplier> = {
      supplierId: ref.id,
      name,
      country: (input.country as string).trim(),
      contact: (input.contact as Supplier['contact']) ?? {},
      notes: (input.notes as string) ?? '',
      active: true,
    }
    tx.set(ref, supplier)
    tx.set(nameIndexRef, { supplierId: ref.id })
  })

  return { supplierId: ref.id }
}

/**
 * Updates a supplier. Renaming moves the `supplierNamesIndex` entry to the
 * new normalized key inside the same transaction, rejecting if that key
 * already belongs to a different supplier. Renaming onto your own current
 * name with different case/spacing is a no-op on the index (same key).
 */
export async function updateSupplier(db: Firestore, input: UpdateSupplierInput): Promise<{ supplierId: string }> {
  if (typeof input.supplierId !== 'string' || !input.supplierId) {
    throw new Error('supplierId is required.')
  }
  const supplierId = input.supplierId
  const updates = { ...input } as Record<string, unknown>
  delete updates.supplierId

  const fields = Object.keys(updates)
  if (fields.length === 0) {
    throw new Error('No fields to update.')
  }
  for (const field of fields) {
    if (!ALLOWED_UPDATE_FIELDS.includes(field)) {
      throw new Error(`Unknown field: ${field}`)
    }
  }
  validateSupplierFields(updates)

  const ref = db.collection('suppliers').doc(supplierId)

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) {
      throw new Error(`Supplier not found: ${supplierId}`)
    }
    const current = snap.data() as Supplier

    let newName: string | undefined
    if ('name' in updates) {
      newName = (updates.name as string).trim()
      const newKey = normalizeSupplierName(newName)
      const oldKey = normalizeSupplierName(current.name)

      if (newKey !== oldKey) {
        const newIndexRef = db.collection('supplierNamesIndex').doc(newKey)
        const newIndexSnap = await tx.get(newIndexRef)
        if (newIndexSnap.exists) {
          throw new Error(`A supplier named "${newName}" already exists.`)
        }
        tx.set(newIndexRef, { supplierId })
        tx.delete(db.collection('supplierNamesIndex').doc(oldKey))
      }
    }

    const patch: Record<string, unknown> = {}
    if (newName !== undefined) patch.name = newName
    if ('country' in updates) patch.country = (updates.country as string).trim()
    if ('contact' in updates) patch.contact = updates.contact
    if ('notes' in updates) patch.notes = updates.notes
    if ('active' in updates) patch.active = updates.active

    tx.update(ref, patch)
  })

  return { supplierId }
}
