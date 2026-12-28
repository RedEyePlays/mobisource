import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { generateSkuCode } from './generateSkuCode.js'
import { generateAccessorySkuCode } from './generateAccessorySkuCode.js'
import { isValidBarcode } from './skuIdentifiers.js'
import { unpricedListPrices } from './skuPricing.js'
import type { AccessoryCategory, Grade, PartType, Sku, SkuKind } from './types.js'

// Fields the catalog's own counter/pricing logic touches directly.
const PRICE_FIELDS = ['listPriceRetail', 'listPriceTier1', 'listPriceTier2', 'listPriceTier3'] as const

// Fields that compose the generated skuCode (per kind) — changing any one
// of them means a different SKU, not an edit, same reasoning `updateSku`
// already applied to partType/model/grade before accessories existed.
// (An update carrying the retired `source` is still refused, as an
// unknown field.)
const IDENTITY_FIELDS = ['kind', 'partType', 'model', 'grade', 'brand', 'category', 'variant', 'trackingMode']
const UPDATE_ONLY_FIELDS = [...PRICE_FIELDS, 'expectedResale', 'displayName', 'barcode', 'quickAdd']

function validatePriceCents(fieldName: string, value: unknown): void {
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new Error(`${fieldName} must be a non-negative integer (cents).`)
  }
}

function parseKind(raw: unknown): SkuKind {
  if (raw == null) return 'part'
  if (raw !== 'part' && raw !== 'accessory') {
    throw new Error("kind must be 'part' or 'accessory'.")
  }
  return raw
}

/** null/'' means no barcode; anything else must look like a real UPC/EAN. */
function parseBarcode(raw: unknown): string | null {
  if (raw == null || raw === '') return null
  if (!isValidBarcode(raw)) {
    throw new Error('barcode must be a numeric string of at least 8 digits.')
  }
  return raw as string
}

export interface CreateSkuInput {
  kind?: unknown
  // part-only
  partType?: unknown
  model?: unknown
  grade?: unknown
  // accessory-only
  brand?: unknown
  displayName?: unknown
  category?: unknown
  variant?: unknown
  barcode?: unknown
  // shared
  trackingMode?: unknown
  listPriceRetail?: unknown
  listPriceTier1?: unknown
  listPriceTier2?: unknown
  listPriceTier3?: unknown
  expectedResale?: unknown
  quickAdd?: unknown
  /** Optional, default true. false parks a SKU that isn't priced yet (e.g. imported from a supplier invoice) where nothing can sell it. */
  active?: unknown
}

export interface CreateSkuResult {
  skuCode: string
  skuNumber: number
}

/**
 * Creates a SKU — a part or an accessory, per docs/SCHEMA.md §1. The code
 * is always generated, never typed (generateSkuCode / generateAccessorySkuCode),
 * and the SKU number is assigned in the same transaction from
 * `counters/skuNumbers` — the same read-and-increment pattern
 * `issueInvoice.ts` already uses for invoice numbers, starting at 10001
 * (the counter defaults to 10000 when the doc doesn't exist yet). A
 * barcode (accessory only) is reserved in `skuBarcodeIndex` in that same
 * transaction, so two concurrent creates can never both claim it — the
 * same pattern `createSupplier` uses for name uniqueness (docs/SCHEMA.md §19).
 */
export async function createSku(db: Firestore, input: CreateSkuInput): Promise<CreateSkuResult> {
  const kind = parseKind(input.kind)

  let skuCode: string
  if (kind === 'accessory') {
    skuCode = generateAccessorySkuCode({
      category: input.category as string,
      brand: input.brand as string,
      variant: input.variant as string,
    })
  } else {
    // Refuse rather than ignore: an old client sending source 'OEM' with
    // grade 'N' would otherwise silently create the wrong product.
    if ('source' in input) {
      throw new Error('source is no longer part of a SKU — the grade says where a part came from (A/B/C pull, N/INC/OLED aftermarket, OEM).')
    }
    skuCode = generateSkuCode({
      partType: input.partType as string,
      model: input.model as string,
      grade: input.grade as string,
    })
  }

  for (const field of PRICE_FIELDS) {
    validatePriceCents(field, (input as Record<string, unknown>)[field])
  }

  if (kind === 'part') {
    validatePriceCents('expectedResale', input.expectedResale)
    if (input.displayName != null || input.barcode != null || input.brand != null) {
      throw new Error('displayName/barcode/brand only apply to an accessory SKU.')
    }
  } else {
    if (input.expectedResale != null) {
      throw new Error('expectedResale only applies to a part SKU — teardown cost allocation never touches an accessory.')
    }
    if (typeof input.displayName !== 'string' || !input.displayName.trim()) {
      throw new Error('displayName is required for an accessory SKU.')
    }
  }

  if (input.trackingMode !== 'serialized' && input.trackingMode !== 'bulk') {
    throw new Error("trackingMode must be 'serialized' or 'bulk'.")
  }
  if (kind === 'accessory' && input.trackingMode !== 'bulk') {
    throw new Error('An accessory SKU is always bulk-tracked.')
  }
  const trackingMode = input.trackingMode

  const barcode = kind === 'accessory' ? parseBarcode(input.barcode) : null
  const quickAdd = input.quickAdd === true
  if (input.active != null && typeof input.active !== 'boolean') {
    throw new Error('active must be a boolean.')
  }
  const active = input.active ?? true

  const ref = db.collection('skus').doc(skuCode)
  const counterRef = db.collection('counters').doc('skuNumbers')
  const barcodeIndexRef = barcode ? db.collection('skuBarcodeIndex').doc(barcode) : null

  const skuNumber = await db.runTransaction(async (tx) => {
    const [existing, counterSnap, barcodeIndexSnap] = await Promise.all([
      tx.get(ref),
      tx.get(counterRef),
      barcodeIndexRef ? tx.get(barcodeIndexRef) : Promise.resolve(null),
    ])
    if (existing.exists) {
      throw new Error(`${skuCode} already exists.`)
    }
    if (barcodeIndexSnap?.exists) {
      throw new Error(`Barcode ${barcode} is already assigned to another SKU.`)
    }

    const lastNumber = counterSnap.exists ? (counterSnap.data() as { last: number }).last : 10000
    const newNumber = lastNumber + 1

    const sku: WithFieldValue<Sku> = {
      skuCode,
      kind,
      skuNumber: newNumber,
      ...(kind === 'accessory'
        ? {
            brand: input.brand as string,
            displayName: (input.displayName as string).trim(),
            category: input.category as AccessoryCategory,
            variant: input.variant as string,
            barcode,
          }
        : {
            partType: input.partType as PartType,
            model: input.model as string,
            grade: input.grade as Grade,
            expectedResale: input.expectedResale as Sku['expectedResale'],
          }),
      trackingMode,
      listPriceRetail: input.listPriceRetail as Sku['listPriceRetail'],
      listPriceTier1: input.listPriceTier1 as Sku['listPriceTier1'],
      listPriceTier2: input.listPriceTier2 as Sku['listPriceTier2'],
      listPriceTier3: input.listPriceTier3 as Sku['listPriceTier3'],
      active,
      quickAdd,
    }
    tx.set(ref, sku)
    tx.set(counterRef, { last: newNumber })
    if (barcodeIndexRef) {
      tx.set(barcodeIndexRef, { skuCode })
    }

    return newNumber
  })

  return { skuCode, skuNumber }
}

export interface UpdateSkuInput {
  skuCode?: unknown
  [field: string]: unknown
}

/**
 * Updates a SKU's non-identity fields: pricing, a part's expectedResale,
 * an accessory's displayName/barcode, and quickAdd. Moving or clearing a
 * barcode updates `skuBarcodeIndex` inside the same transaction, same
 * rename pattern as `updateSupplier`'s name index.
 */
export async function updateSku(db: Firestore, input: UpdateSkuInput): Promise<{ skuCode: string }> {
  const { skuCode, ...updates } = input
  if (typeof skuCode !== 'string' || !skuCode) {
    throw new Error('skuCode is required.')
  }

  for (const field of IDENTITY_FIELDS) {
    if (field in updates) {
      throw new Error(`${field} is immutable — create a new SKU instead.`)
    }
  }
  if ('active' in updates) {
    throw new Error('active can only be changed via deactivateSku.')
  }

  const fields = Object.keys(updates)
  if (fields.length === 0) {
    throw new Error('No fields to update.')
  }
  for (const field of fields) {
    if (!(UPDATE_ONLY_FIELDS as readonly string[]).includes(field)) {
      throw new Error(`Unknown field: ${field}`)
    }
  }
  for (const field of PRICE_FIELDS) {
    if (field in updates) validatePriceCents(field, updates[field])
  }
  if ('expectedResale' in updates) {
    validatePriceCents('expectedResale', updates.expectedResale)
  }
  if ('displayName' in updates && (typeof updates.displayName !== 'string' || !updates.displayName.trim())) {
    throw new Error('displayName must be a non-empty string.')
  }
  if ('quickAdd' in updates && typeof updates.quickAdd !== 'boolean') {
    throw new Error('quickAdd must be a boolean.')
  }

  const ref = db.collection('skus').doc(skuCode)

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) {
      throw new Error(`${skuCode} not found.`)
    }
    const current = snap.data() as Sku
    const currentKind: SkuKind = current.kind ?? 'part'

    if ('expectedResale' in updates && currentKind !== 'part') {
      throw new Error('expectedResale only applies to a part SKU.')
    }
    if (('displayName' in updates || 'barcode' in updates) && currentKind !== 'accessory') {
      throw new Error('displayName/barcode only apply to an accessory SKU.')
    }

    let newBarcode: string | null | undefined
    let newBarcodeIndexSnap: { exists: boolean } | null = null
    const oldBarcode = current.barcode ?? null
    if ('barcode' in updates) {
      newBarcode = parseBarcode(updates.barcode)
      if (newBarcode && newBarcode !== oldBarcode) {
        newBarcodeIndexSnap = await tx.get(db.collection('skuBarcodeIndex').doc(newBarcode))
      }
    }
    if (newBarcodeIndexSnap?.exists) {
      throw new Error(`Barcode ${newBarcode} is already assigned to another SKU.`)
    }

    // expectedResale here only affects FUTURE allocations — a teardown
    // snapshots it into stockItems.allocatedCost at teardown time
    // (allocateDonorCost), never re-read afterward.
    const patch: Record<string, unknown> = {}
    for (const field of PRICE_FIELDS) {
      if (field in updates) patch[field] = updates[field]
    }
    if ('expectedResale' in updates) patch.expectedResale = updates.expectedResale
    if ('displayName' in updates) patch.displayName = (updates.displayName as string).trim()
    if ('quickAdd' in updates) patch.quickAdd = updates.quickAdd

    if (newBarcode !== undefined) {
      if (newBarcode !== oldBarcode) {
        if (newBarcode) {
          tx.set(db.collection('skuBarcodeIndex').doc(newBarcode), { skuCode })
        }
        if (oldBarcode) {
          tx.delete(db.collection('skuBarcodeIndex').doc(oldBarcode))
        }
      }
      patch.barcode = newBarcode
    }

    tx.update(ref, patch)
  })

  return { skuCode }
}

export interface DeactivateSkuInput {
  skuCode?: unknown
}

export async function deactivateSku(db: Firestore, input: DeactivateSkuInput): Promise<{ skuCode: string }> {
  const { skuCode } = input
  if (typeof skuCode !== 'string' || !skuCode) {
    throw new Error('skuCode is required.')
  }

  const ref = db.collection('skus').doc(skuCode)
  const snap = await ref.get()
  if (!snap.exists) {
    throw new Error(`${skuCode} not found.`)
  }

  await ref.update({ active: false })
  return { skuCode }
}

export interface ActivateSkuInput {
  skuCode?: unknown
}

/**
 * Makes an inactive SKU sellable again — the way back for a SKU created
 * inactive because nobody had priced it yet (scripts/importSkus.ts), or one
 * deactivated earlier. docs/SCHEMA.md §3 `skus.active`: refuses while any of
 * the four list prices is still $0 (unpricedListPrices, the same rule the
 * import uses), naming which. Already active is a no-op. A transaction, so
 * the prices checked are the prices at the moment of activation.
 */
export async function activateSku(db: Firestore, input: ActivateSkuInput): Promise<{ skuCode: string }> {
  const { skuCode } = input
  if (typeof skuCode !== 'string' || !skuCode) {
    throw new Error('skuCode is required.')
  }
  const ref = db.collection('skus').doc(skuCode)
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) {
      throw new Error(`${skuCode} not found.`)
    }
    const sku = snap.data() as Sku
    if (sku.active) return
    const unpriced = unpricedListPrices(sku)
    if (unpriced.length > 0) {
      throw new Error(
        `Can't activate ${skuCode}: ${unpriced.join(', ')} ${unpriced.length === 1 ? 'is' : 'are'} still $0. Set all four list prices first.`,
      )
    }
    tx.update(ref, { active: true })
  })
  return { skuCode }
}
