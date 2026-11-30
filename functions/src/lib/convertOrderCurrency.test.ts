import { describe, expect, it } from 'vitest'
import { convertOrderLinesToCAD } from './convertOrderCurrency.js'
import { foreignCents } from './types.js'

function sum(values: number[]) {
  return values.reduce((a, b) => a + b, 0)
}

describe('convertOrderLinesToCAD', () => {
  it('converts the subtotal once and spreads it back across lines, summing exactly', () => {
    // 3 x $100.01 USD @ 1.38 -> subtotal 30003 cents -> round(30003 * 1.38) = 41404
    const lineAmountsOriginal = [10001, 10001, 10001].map(foreignCents)
    const result = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: 1.38 })

    expect(result.subtotalOriginal).toBe(30003)
    expect(result.subtotalCAD).toBe(41404)
    expect(sum(result.lineAmountsCAD)).toBe(41404)
  })

  it('sums to exactly the once-rounded converted subtotal across a sweep of line counts/prices/rates', () => {
    const lineCounts = [1, 2, 3, 5, 7]
    const prices = [1, 99, 2800, 10001, 999999]
    const rates = [1, 1.1, 1.3789, 1.5, 2.3333]

    for (const count of lineCounts) {
      for (const price of prices) {
        for (const rate of rates) {
          const lineAmountsOriginal = Array.from({ length: count }, (_, i) => foreignCents(price + i))
          const result = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: rate })
          const expectedSubtotalCAD = Math.round(result.subtotalOriginal * rate)

          expect(result.subtotalCAD).toBe(expectedSubtotalCAD)
          expect(sum(result.lineAmountsCAD)).toBe(result.subtotalCAD)
          expect(result.lineAmountsCAD).toHaveLength(count)
        }
      }
    }
  })

  it('does not change a stored result when the rate changes afterward — each call is independent', () => {
    const lineAmountsOriginal = [5000].map(foreignCents)
    const first = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: 1.3 })
    const second = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: 1.4 })

    expect(first.subtotalCAD).not.toBe(second.subtotalCAD)
    expect(first.subtotalCAD).toBe(6500)
    expect(second.subtotalCAD).toBe(7000)
  })

  it('handles zero-priced lines without dividing by zero', () => {
    const lineAmountsOriginal = [0, 0].map(foreignCents)
    const result = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: 1.35 })

    expect(result.subtotalOriginal).toBe(0)
    expect(result.subtotalCAD).toBe(0)
    expect(result.lineAmountsCAD).toEqual([0, 0])
  })

  it('handles a single line', () => {
    const lineAmountsOriginal = [28000].map(foreignCents)
    const result = convertOrderLinesToCAD({ lineAmountsOriginal, fxRate: 1.38 })

    expect(result.lineAmountsCAD).toEqual([38640])
  })

  it('rejects an empty lineAmountsOriginal array', () => {
    expect(() => convertOrderLinesToCAD({ lineAmountsOriginal: [], fxRate: 1.3 })).toThrow(
      /non-empty/,
    )
  })

  it('rejects a negative or non-integer line amount', () => {
    expect(() =>
      convertOrderLinesToCAD({ lineAmountsOriginal: [foreignCents(-1)], fxRate: 1.3 }),
    ).toThrow(/non-negative integer/)
    expect(() =>
      convertOrderLinesToCAD({ lineAmountsOriginal: [foreignCents(1.5)], fxRate: 1.3 }),
    ).toThrow(/non-negative integer/)
  })

  it('rejects a non-positive fxRate', () => {
    expect(() =>
      convertOrderLinesToCAD({ lineAmountsOriginal: [foreignCents(100)], fxRate: 0 }),
    ).toThrow(/positive number/)
    expect(() =>
      convertOrderLinesToCAD({ lineAmountsOriginal: [foreignCents(100)], fxRate: -1.3 }),
    ).toThrow(/positive number/)
  })
})
