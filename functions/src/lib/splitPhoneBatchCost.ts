import { cents, type Cents } from './types.js'

export interface BatchPhoneCostInput {
  /** Entered price in the batch's paid currency, or null to share the lump sum. */
  priceCents: Cents | null
}

export interface SplitPhoneBatchCostInput {
  /** Batch total, in the paid currency (CAD or USD cents) — never per-phone. */
  totalPaidCents: Cents
  currency: 'CAD' | 'USD'
  /** Required (positive) when currency is 'USD'; ignored for CAD. */
  fxRate: number | null
  phones: BatchPhoneCostInput[]
}

/**
 * Splits a phone batch's paid-currency total evenly across unpriced phones,
 * each unpriced phone's floor share plus a one-cent bonus to the first
 * `remainder` of them in order — there's no natural value-based tiebreak
 * for an unpriced phone the way there is in teardown cost allocation (§4),
 * so "first in order" is the deterministic rule here, same reasoning as
 * allocateShipping's "remainder to the first non-overridden line".
 *
 * Priced phones keep their price exactly. Priced phones summing to more
 * than the total is always an error; if every phone is priced, they must
 * sum to the total exactly (nothing is left to absorb a shortfall).
 */
function splitEvenlyAroundPriced(totalCents: number, phones: BatchPhoneCostInput[]): Cents[] {
  const pricedIndices: number[] = []
  const unpricedIndices: number[] = []
  let pricedSum = 0

  phones.forEach((phone, i) => {
    if (phone.priceCents != null) {
      pricedIndices.push(i)
      pricedSum += phone.priceCents
    } else {
      unpricedIndices.push(i)
    }
  })

  const remaining = totalCents - pricedSum
  if (remaining < 0) {
    throw new Error(
      `Priced phones total ${pricedSum} cents, which is ${-remaining} cents more than the batch total of ${totalCents} cents.`,
    )
  }
  if (unpricedIndices.length === 0 && remaining !== 0) {
    throw new Error(
      `Priced phones total ${pricedSum} cents, which is ${remaining} cents short of the batch total of ${totalCents} cents.`,
    )
  }

  const result = new Array<Cents>(phones.length)
  for (const i of pricedIndices) {
    result[i] = phones[i].priceCents as Cents
  }

  if (unpricedIndices.length > 0) {
    const perPhone = Math.floor(remaining / unpricedIndices.length)
    const remainder = remaining - perPhone * unpricedIndices.length
    unpricedIndices.forEach((i, position) => {
      result[i] = cents(perPhone + (position < remainder ? 1 : 0))
    })
  }

  return result
}

/**
 * Re-splits an already-converted CAD total across phones in proportion to
 * their paid-currency shares (the `weights`) — the same floor-division-
 * plus-remainder-to-the-largest-weight shape allocateDonorCost uses for
 * teardown cost allocation (§4), applied here to a currency conversion
 * instead of resale-value proportions. BigInt throughout so no
 * floating-point rounding creeps into the split.
 */
function proportionalSplit(totalCents: number, weights: Cents[]): Cents[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  if (totalWeight === 0) {
    return weights.map(() => cents(0))
  }

  const total = BigInt(totalCents)
  const totalWeightBig = BigInt(totalWeight)

  const shares = weights.map((w) => cents(Number((total * BigInt(w)) / totalWeightBig)))
  const allocatedSoFar = shares.reduce((sum, s) => sum + s, 0)
  const remainder = totalCents - allocatedSoFar

  let highestIndex = 0
  for (let i = 1; i < weights.length; i++) {
    if (weights[i] > weights[highestIndex]) highestIndex = i
  }
  shares[highestIndex] = cents(shares[highestIndex] + remainder)

  return shares
}

/**
 * Splits a phone batch's total cost across its phones, per docs/SCHEMA.md
 * §19. Returns each phone's cost in CAD cents, in the same order as
 * `phones`, always summing to exactly the once-converted CAD total.
 *
 * USD deals convert the batch total once, at the entered rate, then
 * spread that CAD total back across phones in proportion to how the
 * paid-currency total was split — never converting each phone separately,
 * since several independently-rounded conversions don't add up to one.
 */
export function splitPhoneBatchCost({
  totalPaidCents,
  currency,
  fxRate,
  phones,
}: SplitPhoneBatchCostInput): Cents[] {
  if (!Array.isArray(phones) || phones.length === 0) {
    throw new Error('phones must be a non-empty array.')
  }
  if (!Number.isInteger(totalPaidCents) || totalPaidCents < 0) {
    throw new Error('totalPaidCents must be a non-negative integer (cents).')
  }
  for (const phone of phones) {
    if (phone.priceCents != null && (!Number.isInteger(phone.priceCents) || phone.priceCents < 0)) {
      throw new Error('Each phone price must be a non-negative integer (cents), or null.')
    }
  }
  if (currency === 'USD' && !(typeof fxRate === 'number' && fxRate > 0)) {
    throw new Error('fxRate must be a positive number for a USD batch.')
  }

  const paidShares = splitEvenlyAroundPriced(totalPaidCents, phones)

  if (currency === 'CAD') {
    return paidShares
  }

  if (totalPaidCents === 0) {
    return phones.map(() => cents(0))
  }

  const totalCAD = cents(Math.round(totalPaidCents * (fxRate as number)))
  return proportionalSplit(totalCAD, paidShares)
}
