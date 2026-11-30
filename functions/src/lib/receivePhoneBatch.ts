import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { parseCalendarDate } from './parseCalendarDate.js'
import { splitPhoneBatchCost } from './splitPhoneBatchCost.js'
import { cents } from './types.js'
import type {
  Cents,
  Donor,
  DonorCondition,
  DonorCosts,
  DonorSource,
  PhoneBatch,
  PhoneBatchCosts,
  PurchaseCurrency,
  StockMovement,
  Supplier,
} from './types.js'

// 2 batch docs (phoneBatches + phoneBatchCosts) + 3 writes per phone
// (donor + donorCosts + receive movement) must stay under Firestore's
// 500-write transaction limit: 2 + 3*150 = 452, with headroom to spare.
// (Was 2 writes/phone and 200 phones before docs/SCHEMA.md §22 split
// purchaseCost/fxRate/totalPaid/totalCAD into sibling cost docs.)
export const MAX_PHONES_PER_BATCH = 150

const CONDITIONS: readonly DonorCondition[] = ['A', 'B', 'C', 'D']
const SOURCES: readonly DonorSource[] = ['local', 'china', 'trade-in']
const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function isCondition(value: unknown): value is DonorCondition {
  return typeof value === 'string' && (CONDITIONS as readonly string[]).includes(value)
}

function isSource(value: unknown): value is DonorSource {
  return typeof value === 'string' && (SOURCES as readonly string[]).includes(value)
}

function isCurrency(value: unknown): value is PurchaseCurrency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value)
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export interface ReceivePhoneBatchPhoneInput {
  model?: unknown
  imei?: unknown
  imeiBlankReason?: unknown
  condition?: unknown
  /** Optional entered price, in the batch's paid currency cents. Omit/null to share the lump sum. */
  priceCents?: unknown
  notes?: unknown
}

export interface ReceivePhoneBatchInput {
  supplierId?: unknown
  /** 'YYYY-MM-DD' — the day of the deal, not today. */
  purchaseDate?: unknown
  currency?: unknown
  /** Required (positive) when currency is 'USD'. */
  fxRate?: unknown
  /** Batch total, in the paid currency cents. */
  totalPaidCents?: unknown
  source?: unknown
  notes?: unknown
  phones?: unknown
}

interface ParsedPhone {
  model: string
  imei: string
  imeiBlankReason: string
  condition: DonorCondition
  priceCents: Cents | null
  notes: string
}

interface ParsedInput {
  supplierId: string
  purchaseDate: Date
  currency: PurchaseCurrency
  fxRate: number | null
  totalPaidCents: Cents
  source: DonorSource
  notes: string
  phones: ParsedPhone[]
}

function parseInput(raw: ReceivePhoneBatchInput): ParsedInput {
  if (typeof raw.supplierId !== 'string' || !raw.supplierId) {
    throw new Error('supplierId is required.')
  }
  const purchaseDate = parseCalendarDate(raw.purchaseDate)

  if (!isCurrency(raw.currency)) {
    throw new Error(`currency must be one of ${CURRENCIES.join(', ')}.`)
  }
  if (raw.currency === 'USD' && !(typeof raw.fxRate === 'number' && raw.fxRate > 0)) {
    throw new Error('fxRate is required and must be a positive number when currency is USD.')
  }
  if (!Number.isInteger(raw.totalPaidCents) || (raw.totalPaidCents as number) < 0) {
    throw new Error('totalPaidCents must be a non-negative integer (cents).')
  }
  if (!isSource(raw.source)) {
    throw new Error(`source must be one of ${SOURCES.join(', ')}.`)
  }
  if (!Array.isArray(raw.phones) || raw.phones.length === 0) {
    throw new Error('phones must be a non-empty array.')
  }
  if (raw.phones.length > MAX_PHONES_PER_BATCH) {
    throw new Error(`A batch can have at most ${MAX_PHONES_PER_BATCH} phones (got ${raw.phones.length}).`)
  }

  const seenImeis = new Map<string, number>()
  const phones: ParsedPhone[] = (raw.phones as ReceivePhoneBatchPhoneInput[]).map((phone, index) => {
    const phoneNumber = index + 1
    if (typeof phone.model !== 'string' || !phone.model.trim()) {
      throw new Error(`model is required for phone ${phoneNumber}.`)
    }
    if (!isCondition(phone.condition)) {
      throw new Error(`condition must be one of ${CONDITIONS.join(', ')} for phone ${phoneNumber}.`)
    }

    const imei = typeof phone.imei === 'string' ? phone.imei.trim() : ''
    const imeiBlankReason = typeof phone.imeiBlankReason === 'string' ? phone.imeiBlankReason.trim() : ''
    if (!imei && !imeiBlankReason) {
      throw new Error(`imeiBlankReason is required when imei is blank for phone ${phoneNumber}.`)
    }
    if (imei) {
      const firstSeenAt = seenImeis.get(imei)
      if (firstSeenAt != null) {
        throw new Error(`Duplicate IMEI ${imei} on phone ${firstSeenAt} and phone ${phoneNumber}.`)
      }
      seenImeis.set(imei, phoneNumber)
    }

    let priceCents: Cents | null = null
    if (phone.priceCents != null) {
      if (!Number.isInteger(phone.priceCents) || (phone.priceCents as number) < 0) {
        throw new Error(`priceCents for phone ${phoneNumber} must be a non-negative integer (cents).`)
      }
      priceCents = cents(phone.priceCents as number)
    }

    return {
      model: phone.model.trim(),
      imei,
      imeiBlankReason: imei ? '' : imeiBlankReason,
      condition: phone.condition,
      priceCents,
      notes: typeof phone.notes === 'string' ? phone.notes : '',
    }
  })

  return {
    supplierId: raw.supplierId,
    purchaseDate,
    currency: raw.currency,
    fxRate: raw.currency === 'CAD' ? null : (raw.fxRate as number),
    totalPaidCents: cents(raw.totalPaidCents as number),
    source: raw.source,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    phones,
  }
}

export interface ReceivePhoneBatchResult {
  batchId: string
  donorIds: string[]
  phoneCostsCAD: Cents[]
  /** Non-blocking — an IMEI in this batch matches an existing intact donor. */
  imeiWarnings: string[]
}

/**
 * Receives a purchase batch of phones, per docs/SCHEMA.md §19, atomically:
 * the batch doc, one donor per phone (carrying supplierId/batchId), and
 * one `receive` stockMovements row per phone — all or nothing.
 *
 * `db` is a Firestore instance (admin SDK) so this is callable directly
 * from tests against the emulator, without going through the onCall
 * wrapper, matching this codebase's other transactional callables.
 */
export async function receivePhoneBatch(
  db: Firestore,
  rawInput: ReceivePhoneBatchInput,
): Promise<ReceivePhoneBatchResult> {
  const input = parseInput(rawInput)

  const batchRef = db.collection('phoneBatches').doc()
  const batchCostsRef = db.collection('phoneBatchCosts').doc(batchRef.id)
  const donorRefs = input.phones.map(() => db.collection('donors').doc())
  const movementRefs = input.phones.map(() => db.collection('stockMovements').doc())
  const nonBlankImeis = input.phones.map((p) => p.imei).filter((imei) => imei !== '')

  return db.runTransaction(async (tx) => {
    const supplierRef = db.collection('suppliers').doc(input.supplierId)
    const supplierSnap = await tx.get(supplierRef)
    if (!supplierSnap.exists) {
      throw new Error(`Supplier not found: ${input.supplierId}`)
    }
    const supplier = supplierSnap.data() as Supplier
    if (!supplier.active) {
      throw new Error(`${supplier.name} is inactive and can't take a new batch.`)
    }

    // Warn, don't block, on an IMEI that matches an existing intact donor —
    // same reasoning as intakeDonor (a re-purchase and a data-entry mistake
    // look the same here). Firestore `in` queries take at most 30 values,
    // so the lookup is chunked.
    const imeiWarnings: string[] = []
    for (const imeiChunk of chunk(nonBlankImeis, 30)) {
      const existingSnap = await tx.get(
        db.collection('donors').where('imei', 'in', imeiChunk).where('status', '==', 'intact'),
      )
      for (const doc of existingSnap.docs) {
        const existingImei = (doc.data() as Donor).imei
        imeiWarnings.push(`An intact donor with IMEI ${existingImei} already exists (${doc.id}).`)
      }
    }

    const phoneCostsCAD = splitPhoneBatchCost({
      totalPaidCents: input.totalPaidCents,
      currency: input.currency,
      fxRate: input.fxRate,
      phones: input.phones.map((phone) => ({ priceCents: phone.priceCents })),
    })

    const totalCAD =
      input.currency === 'CAD'
        ? input.totalPaidCents
        : cents(Math.round(input.totalPaidCents * (input.fxRate as number)))

    // The whole-PR invariant: phoneBatches.totalCAD must equal
    // Σ donors.purchaseCost for this batch. splitPhoneBatchCost already
    // guarantees this by construction, but assert it explicitly, right
    // before writing anything, so a future change to that function can
    // never silently drift the two apart (docs/SCHEMA.md §19).
    const costSum = phoneCostsCAD.reduce((sum, cost) => sum + cost, 0)
    if (costSum !== totalCAD) {
      throw new Error(`Phone costs sum to ${costSum}, expected ${totalCAD}.`)
    }

    const donorIds = donorRefs.map((ref) => ref.id)

    input.phones.forEach((phone, i) => {
      const donor: WithFieldValue<Donor> = {
        model: phone.model,
        imei: phone.imei,
        imeiBlankReason: phone.imeiBlankReason,
        purchaseDate: Timestamp.fromDate(input.purchaseDate),
        source: input.source,
        supplierRef: supplier.name,
        supplierId: input.supplierId,
        batchId: batchRef.id,
        condition: phone.condition,
        status: 'intact',
        teardownId: '',
        resoldBuyerId: '',
        notes: phone.notes,
      }
      tx.set(donorRefs[i], donor)

      // docs/SCHEMA.md §22 — same split as intakeDonor.ts.
      const donorCosts: WithFieldValue<DonorCosts> = {
        purchaseCost: phoneCostsCAD[i],
        purchaseCurrency: input.currency,
        fxRateUsed: input.fxRate,
        resoldPrice: null,
        resoldDate: null,
      }
      tx.set(db.collection('donorCosts').doc(donorRefs[i].id), donorCosts)

      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRefs[i].id,
        at: FieldValue.serverTimestamp(),
        type: 'receive',
        skuCode: null,
        itemId: donorRefs[i].id,
        qty: 1,
        unitCost: phoneCostsCAD[i],
        ref: donorRefs[i].id,
        brand: 'mobisource',
        note: '',
      }
      tx.set(movementRefs[i], movement)
    })

    const batch: WithFieldValue<PhoneBatch> = {
      batchId: batchRef.id,
      supplierId: input.supplierId,
      supplierName: supplier.name,
      purchaseDate: Timestamp.fromDate(input.purchaseDate),
      currency: input.currency,
      phoneCount: input.phones.length,
      donorIds,
      notes: input.notes,
      createdAt: FieldValue.serverTimestamp(),
    }
    tx.set(batchRef, batch)

    // docs/SCHEMA.md §22 — fxRate/totalPaid/totalCAD live here, same
    // transaction, never on the public phoneBatches doc above.
    const batchCosts: WithFieldValue<PhoneBatchCosts> = {
      fxRate: input.fxRate,
      totalPaid: input.totalPaidCents,
      totalCAD,
    }
    tx.set(batchCostsRef, batchCosts)

    return { batchId: batchRef.id, donorIds, phoneCostsCAD, imeiWarnings }
  })
}
