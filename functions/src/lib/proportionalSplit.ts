import { cents, type Cents } from './types.js'

/**
 * Splits a total (in cents) across a set of non-negative integer weights,
 * proportionally, so the shares always sum to exactly `totalCents` — the
 * same floor-division-plus-remainder-to-the-largest-weight shape
 * allocateDonorCost uses for teardown cost allocation (§4), generalized
 * here so splitPhoneBatchCost (§19, currency conversion) and order
 * currency conversion (§20) can both reuse it instead of duplicating the
 * same careful rounding logic. BigInt throughout so no floating-point
 * rounding creeps into the split.
 *
 * If every weight is zero (the only way `totalWeight` can be zero, since
 * weights are never negative), every share is zero — there's nothing to
 * divide totalCents by, and nothing to proportion it against.
 */
export function proportionalSplit(totalCents: number, weights: number[]): Cents[] {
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
