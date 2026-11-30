import { describe, expect, it } from 'vitest'
import { applyDiscounts } from './applyDiscounts.js'
import { cents } from './types.js'
import type { DiscountLine } from './applyDiscounts.js'

function line(listUnitPrice: number, unitCost = 0, qty = 1): DiscountLine {
  return { listUnitPrice: cents(listUnitPrice), unitCost: cents(unitCost), qty }
}

describe('applyDiscounts', () => {
  it('returns list prices unchanged when no discounts are given', () => {
    const result = applyDiscounts([line(5000), line(3000)], [], null)
    expect(result.unitPrices).toEqual([5000, 3000])
    expect(result.lineOverrides).toEqual([])
    expect(result.saleDiscount).toBeNull()
  })

  it('applies a line override', () => {
    const result = applyDiscounts([line(5000, 2000)], [{ index: 0, unitPrice: 4000 }], null)
    expect(result.unitPrices).toEqual([4000])
    expect(result.lineOverrides).toEqual([
      { index: 0, listUnitPrice: 5000, overriddenUnitPrice: 4000, belowCost: false },
    ])
  })

  it('allows a line override below cost, flagging belowCost — but never rejects it', () => {
    const result = applyDiscounts([line(5000, 4500)], [{ index: 0, unitPrice: 4000 }], null)
    expect(result.unitPrices).toEqual([4000])
    expect(result.lineOverrides[0].belowCost).toBe(true)
  })

  it('rejects a negative line override', () => {
    expect(() => applyDiscounts([line(5000)], [{ index: 0, unitPrice: -1 }], null)).toThrow(/non-negative integer/)
  })

  it('rejects an out-of-range override index', () => {
    expect(() => applyDiscounts([line(5000)], [{ index: 1, unitPrice: 100 }], null)).toThrow(/out of range/)
  })

  it('rejects a duplicate override for the same line', () => {
    expect(() =>
      applyDiscounts([line(5000)], [{ index: 0, unitPrice: 100 }, { index: 0, unitPrice: 200 }], null),
    ).toThrow(/duplicate/)
  })

  it('splits a $10 sale discount across three lines of $50/$30/$20 into $5/$3/$2 off', () => {
    const result = applyDiscounts([line(5000), line(3000), line(2000)], [], { type: 'amount', value: 1000 })
    expect(result.unitPrices).toEqual([4500, 2700, 1800])
    expect(result.saleDiscount).toEqual({ type: 'amount', value: 1000, amountCents: 1000 })
  })

  it('applies a percent discount on the discounted (post-override) subtotal', () => {
    const result = applyDiscounts(
      [line(5000), line(3000)],
      [{ index: 0, unitPrice: 4000 }],
      { type: 'percent', value: 10 },
    )
    // post-override totals: 4000, 3000 -> subtotal 7000 -> 10% = 700 off,
    // split proportionally: 400 off line 0, 300 off line 1
    expect(result.unitPrices).toEqual([3600, 2700])
    expect(result.saleDiscount?.amountCents).toBe(700)
  })

  it('rounds a 10% discount that does not divide evenly, with cents summing exactly to the subtotal', () => {
    // $1.00, $1.00, $1.00 -> subtotal $3.00 -> 10% = 30 cents, split 1:1:1
    // among weights 100/100/100: floor(30*100/300)=10 each, remainder 0.
    const evenResult = applyDiscounts([line(100), line(100), line(100)], [], { type: 'percent', value: 10 })
    expect(evenResult.unitPrices).toEqual([90, 90, 90])
    expect(evenResult.unitPrices.reduce((a, b) => a + b, 0)).toBe(270)

    // Uneven weights: $1.00, $2.00, $3.00 -> subtotal $6.00 -> 10% = 60 cents.
    const unevenResult = applyDiscounts([line(100), line(200), line(300)], [], { type: 'percent', value: 10 })
    const subtotalAfter = unevenResult.unitPrices.reduce((a, b) => a + b, 0)
    expect(subtotalAfter).toBe(600 - 60)
  })

  it('rejects a discount amount that exceeds the subtotal', () => {
    expect(() => applyDiscounts([line(1000)], [], { type: 'amount', value: 1001 })).toThrow(/exceeds the subtotal/)
  })

  it('rejects a percent discount outside 0-100', () => {
    expect(() => applyDiscounts([line(1000)], [], { type: 'percent', value: 101 })).toThrow(/between 0 and 100/)
    expect(() => applyDiscounts([line(1000)], [], { type: 'percent', value: -1 })).toThrow(/between 0 and 100/)
  })

  it('rejects a negative dollar-amount discount', () => {
    expect(() => applyDiscounts([line(1000)], [], { type: 'amount', value: -1 })).toThrow(/non-negative integer/)
  })

  it('allows a zero discount (no-op)', () => {
    const result = applyDiscounts([line(1000), line(2000)], [], { type: 'amount', value: 0 })
    expect(result.unitPrices).toEqual([1000, 2000])
    expect(result.saleDiscount?.amountCents).toBe(0)
  })

  it('allows discounting a cart down to exactly $0', () => {
    const result = applyDiscounts([line(1000), line(2000)], [], { type: 'amount', value: 3000 })
    expect(result.unitPrices).toEqual([0, 0])
  })

  it('rejects a discount that cannot be split evenly within a multi-unit line, rather than approximate', () => {
    // A single bulk line, qty 3 @ $1.00 = $3.00 total; a $0.01 discount
    // can't produce a uniform integer-cent per-unit price for 3 units.
    expect(() =>
      applyDiscounts([line(100, 0, 3)], [], { type: 'amount', value: 1 }),
    ).toThrow(/can't be split evenly/)
  })

  it('handles a discount that divides evenly within a multi-unit line', () => {
    const result = applyDiscounts([line(100, 0, 4)], [], { type: 'amount', value: 40 })
    expect(result.unitPrices).toEqual([90])
  })

  it('handles a single-line cart', () => {
    const result = applyDiscounts([line(10000)], [], { type: 'percent', value: 25 })
    expect(result.unitPrices).toEqual([7500])
  })

  it('handles zero-priced lines without dividing by zero', () => {
    const result = applyDiscounts([line(0), line(1000)], [], { type: 'amount', value: 100 })
    expect(result.unitPrices).toEqual([0, 900])
  })
})
