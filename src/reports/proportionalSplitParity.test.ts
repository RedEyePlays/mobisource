import { describe, expect, it } from 'vitest'
import { splitProportionally } from './aggregations'
import { proportionalSplit } from '../../functions/src/lib/proportionalSplit.js'

// Fix 3 (sale costs on all order lines) requires this file's split to stay
// byte-for-byte identical to functions/src/lib/proportionalSplit.ts's — the
// two must never drift apart silently, since each is the only thing
// standing between "shares sum to exactly the order's cost" and a slow
// accounting leak. This test is the brief's explicit guard against that.
describe('splitProportionally / proportionalSplit parity', () => {
  const cases: { total: number; weights: number[] }[] = [
    { total: 0, weights: [100, 200, 300] },
    { total: 100, weights: [0, 0, 0] },
    { total: 1000, weights: [1] },
    { total: 1000, weights: [100, 100, 100] },
    { total: 1000, weights: [1, 2, 3] },
    { total: 3000, weights: [5000, 3000, 2000] },
    { total: 33, weights: [30000, 1000] },
    { total: 2500, weights: [833, 833, 834] },
    { total: 1, weights: [1, 1, 1, 1, 1, 1, 1] },
    { total: 999999, weights: [7, 13, 1, 999, 42] },
  ]

  for (const { total, weights } of cases) {
    it(`matches for total=${total}, weights=${JSON.stringify(weights)}`, () => {
      expect(splitProportionally(total, weights)).toEqual(proportionalSplit(total, weights))
    })
  }
})
