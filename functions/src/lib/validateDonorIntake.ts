import type { DonorCondition, DonorSource, PurchaseCurrency } from './types.js'

const CONDITIONS: readonly DonorCondition[] = ['A', 'B', 'C', 'D']
const SOURCES: readonly DonorSource[] = ['local', 'china', 'trade-in']
const CURRENCIES: readonly PurchaseCurrency[] = ['CAD', 'USD']

function isDonorCondition(value: unknown): value is DonorCondition {
  return typeof value === 'string' && (CONDITIONS as readonly string[]).includes(value)
}

function isDonorSource(value: unknown): value is DonorSource {
  return typeof value === 'string' && (SOURCES as readonly string[]).includes(value)
}

function isPurchaseCurrency(value: unknown): value is PurchaseCurrency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value)
}

export interface DonorIntakeInput {
  model?: unknown
  purchaseCost?: unknown
  condition?: unknown
  source?: unknown
  supplierId?: unknown
  purchaseCurrency?: unknown
  fxRateUsed?: unknown
  imei?: unknown
  imeiBlankReason?: unknown
  notes?: unknown
}

/**
 * Validates donor intake input per docs/SCHEMA.md §3/§19. Throws on the
 * first problem found; callers should not attempt to partially apply the
 * input. Only checks supplierId's shape — whether it actually names an
 * existing, active supplier needs a Firestore read, done by the caller
 * inside its own transaction (same pattern as a SKU existence check).
 *
 * supplierId is optional here — single intake covers walk-ins and
 * trade-ins from the public, who have no supplier. Missing or '' means
 * walk-in/unknown; anything else must be a string (a number or other
 * shape is still rejected, since that can only be a caller bug, never a
 * legitimate "no supplier").
 */
export function validateDonorIntake(data: DonorIntakeInput): void {
  if (!Number.isInteger(data.purchaseCost) || (data.purchaseCost as number) < 0) {
    throw new Error('purchaseCost must be a non-negative integer (cents).')
  }
  if (!isDonorCondition(data.condition)) {
    throw new Error(`condition must be one of ${CONDITIONS.join(', ')}.`)
  }
  if (!isDonorSource(data.source)) {
    throw new Error(`source must be one of ${SOURCES.join(', ')}.`)
  }
  if (data.supplierId != null && typeof data.supplierId !== 'string') {
    throw new Error('supplierId must be a string.')
  }
  if (!isPurchaseCurrency(data.purchaseCurrency)) {
    throw new Error(`purchaseCurrency must be one of ${CURRENCIES.join(', ')}.`)
  }
  if (data.purchaseCurrency !== 'CAD' && !(typeof data.fxRateUsed === 'number' && data.fxRateUsed > 0)) {
    throw new Error('fxRateUsed is required and must be a positive number when purchaseCurrency is not CAD.')
  }
  if (!data.imei && !(typeof data.imeiBlankReason === 'string' && data.imeiBlankReason.trim())) {
    throw new Error('imeiBlankReason is required when imei is blank.')
  }
}
