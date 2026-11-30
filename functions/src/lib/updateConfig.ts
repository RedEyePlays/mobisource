import type { Firestore } from 'firebase-admin/firestore'
import type { BusinessConfig, TaxConfig, TaxRateEntry } from './types.js'

export interface UpdateBusinessConfigInput {
  legalName: unknown
  address: unknown
  email: unknown
  phone: unknown
  hstNumber: unknown
  logoUrl?: unknown
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`)
  }
  return value.trim()
}

/** docs/SCHEMA.md §22 Settings — business details shown on invoices/credit notes/receipts from the moment this commits; an already-issued invoice keeps its own frozen snapshot (issueInvoice.ts copies config/business in at issue time), so this never touches past documents. */
export async function updateBusinessConfig(db: Firestore, input: UpdateBusinessConfigInput): Promise<BusinessConfig> {
  const config: BusinessConfig = {
    legalName: requireString(input.legalName, 'legalName'),
    address: requireString(input.address, 'address'),
    email: requireString(input.email, 'email'),
    phone: requireString(input.phone, 'phone'),
    hstNumber: requireString(input.hstNumber, 'hstNumber'),
    ...(typeof input.logoUrl === 'string' && input.logoUrl ? { logoUrl: input.logoUrl } : {}),
  }
  await db.collection('config').doc('business').set(config)
  return config
}

export interface AddTaxRateInput {
  effectiveFrom: unknown
  rateBps: unknown
}

/**
 * Appends a new dated HST rate — docs/SCHEMA.md §11/§22. Past entries are
 * never edited, matching how an order's own frozen taxRateBps already
 * works: `effectiveFrom` must be today or later (server-clock "today", not
 * trusted from the client), so a new rate can never retroactively change
 * tax already charged on a past order.
 */
export async function addTaxRate(db: Firestore, { effectiveFrom, rateBps }: AddTaxRateInput): Promise<TaxConfig> {
  if (!(typeof rateBps === 'number' && Number.isInteger(rateBps) && rateBps >= 0 && rateBps <= 10000)) {
    throw new Error('rateBps must be an integer between 0 and 10000 (basis points).')
  }
  const date = new Date(effectiveFrom as string)
  if (Number.isNaN(date.getTime())) {
    throw new Error('effectiveFrom must be a valid date.')
  }
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  if (date.getTime() < todayStart.getTime()) {
    throw new Error('effectiveFrom must be today or later — a past rate can never be added retroactively.')
  }

  const ref = db.collection('config').doc('tax')
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const existing = snap.exists ? (snap.data() as TaxConfig).rates : []
    const newEntry: TaxRateEntry = { effectiveFrom: date as unknown as TaxRateEntry['effectiveFrom'], rateBps }
    const config: TaxConfig = { rates: [...existing, newEntry] }
    tx.set(ref, config)
    return config
  })
}

export interface UpdateSalesConfigInput {
  staffDiscountLimitPct: unknown
  defaultUsdCadRate?: unknown
}

export interface SalesConfigResult {
  staffDiscountLimitPct: number
  defaultUsdCadRate: number | null
}

/** docs/SCHEMA.md §22 — createOrder.ts reads staffDiscountLimitPct to enforce the server-side staff discount ceiling. defaultUsdCadRate only ever pre-fills a USD sale form; nothing applies it automatically. */
export async function updateSalesConfig(db: Firestore, input: UpdateSalesConfigInput): Promise<SalesConfigResult> {
  const { staffDiscountLimitPct, defaultUsdCadRate } = input
  if (!(typeof staffDiscountLimitPct === 'number' && staffDiscountLimitPct >= 0 && staffDiscountLimitPct <= 100)) {
    throw new Error('staffDiscountLimitPct must be a number between 0 and 100.')
  }
  let rate: number | null = null
  if (defaultUsdCadRate != null) {
    if (!(typeof defaultUsdCadRate === 'number' && defaultUsdCadRate > 0)) {
      throw new Error('defaultUsdCadRate must be a positive number, or omitted.')
    }
    rate = defaultUsdCadRate
  }
  const config: SalesConfigResult = { staffDiscountLimitPct, defaultUsdCadRate: rate }
  await db.collection('config').doc('sales').set(config)
  return config
}
