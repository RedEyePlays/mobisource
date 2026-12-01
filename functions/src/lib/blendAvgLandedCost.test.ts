import { describe, expect, it } from 'vitest'
import { blendAvgLandedCost } from './blendAvgLandedCost.js'
import { cents } from './types.js'

describe('blendAvgLandedCost', () => {
  it('sets the average outright when there is no existing stock', () => {
    expect(blendAvgLandedCost(null, 50, cents(420))).toBe(420)
  })

  it('takes the qty-weighted average', () => {
    // (10 × 60.00 + 10 × 80.00) / 20
    expect(blendAvgLandedCost({ qtyOnHand: 10, avgLandedCost: cents(6000) }, 10, cents(8000))).toBe(7000)
    // 50 cables at 4.20 onto 20 at 5.00: (20×500 + 50×420) / 70 = 442.857…
    expect(blendAvgLandedCost({ qtyOnHand: 20, avgLandedCost: cents(500) }, 50, cents(420))).toBe(443)
  })

  it('rounds the remainder to the nearest cent', () => {
    // (1×100 + 2×101) / 3 = 100.67
    expect(blendAvgLandedCost({ qtyOnHand: 1, avgLandedCost: cents(100) }, 2, cents(101))).toBe(101)
    // (2×100 + 1×101) / 3 = 100.33
    expect(blendAvgLandedCost({ qtyOnHand: 2, avgLandedCost: cents(100) }, 1, cents(101))).toBe(100)
  })

  it('treats an existing pair with nothing on hand as the new cost', () => {
    expect(blendAvgLandedCost({ qtyOnHand: 0, avgLandedCost: cents(9999) }, 5, cents(420))).toBe(420)
  })

  it('pulls the average down with a zero-cost line — which is why $0 needs confirming', () => {
    expect(blendAvgLandedCost({ qtyOnHand: 10, avgLandedCost: cents(500) }, 10, cents(0))).toBe(250)
    expect(blendAvgLandedCost(null, 1, cents(0))).toBe(0)
  })

  it('handles a single unit', () => {
    expect(blendAvgLandedCost({ qtyOnHand: 1, avgLandedCost: cents(1000) }, 1, cents(2001))).toBe(1501) // 1500.5 rounds up
  })

  it('refuses zero, negative and fractional quantities', () => {
    expect(() => blendAvgLandedCost(null, 0, cents(1))).toThrow(/positive integer/)
    expect(() => blendAvgLandedCost(null, -3, cents(1))).toThrow(/positive integer/)
    expect(() => blendAvgLandedCost(null, 1.5, cents(1))).toThrow(/positive integer/)
  })

  it('refuses a blend that leaves nothing on hand (negative existing stock)', () => {
    expect(() => blendAvgLandedCost({ qtyOnHand: -5, avgLandedCost: cents(100) }, 5, cents(100))).toThrow(/nothing on hand/)
  })
})
