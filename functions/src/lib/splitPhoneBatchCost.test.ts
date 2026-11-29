import { describe, expect, it } from 'vitest'
import { splitPhoneBatchCost } from './splitPhoneBatchCost.js'
import { cents } from './types.js'

function unpriced(n: number) {
  return Array.from({ length: n }, () => ({ priceCents: null }))
}

function sum(shares: number[]) {
  return shares.reduce((a, b) => a + b, 0)
}

describe('splitPhoneBatchCost', () => {
  it('splits a lump sum over 3 phones: 333.34 / 333.33 / 333.33, summing to exactly $1,000.00', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(100000),
      currency: 'CAD',
      fxRate: null,
      phones: unpriced(3),
    })
    expect(result).toEqual([33334, 33333, 33333])
    expect(sum(result)).toBe(100000)
  })

  it('keeps all-priced phones exactly as entered when they sum to the total', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(60000),
      currency: 'CAD',
      fxRate: null,
      phones: [{ priceCents: cents(20000) }, { priceCents: cents(25000) }, { priceCents: cents(15000) }],
    })
    expect(result).toEqual([20000, 25000, 15000])
  })

  it('rejects all-priced phones $1 short of the total, saying by how much', () => {
    expect(() =>
      splitPhoneBatchCost({
        totalPaidCents: cents(60000),
        currency: 'CAD',
        fxRate: null,
        phones: [{ priceCents: cents(20000) }, { priceCents: cents(25000) }, { priceCents: cents(14900) }],
      }),
    ).toThrow(/100 cents short/)
  })

  it('rejects all-priced phones that sum to more than the total, saying by how much', () => {
    expect(() =>
      splitPhoneBatchCost({
        totalPaidCents: cents(60000),
        currency: 'CAD',
        fxRate: null,
        phones: [{ priceCents: cents(30000) }, { priceCents: cents(25000) }, { priceCents: cents(15000) }],
      }),
    ).toThrow(/10000 cents more/)
  })

  it('splits a mixed batch: $500 total with one phone at $200 -> $200 / $150 / $150', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(50000),
      currency: 'CAD',
      fxRate: null,
      phones: [{ priceCents: cents(20000) }, { priceCents: null }, { priceCents: null }],
    })
    expect(result).toEqual([20000, 15000, 15000])
  })

  it('rejects priced phones exceeding the total even when unpriced phones exist', () => {
    expect(() =>
      splitPhoneBatchCost({
        totalPaidCents: cents(50000),
        currency: 'CAD',
        fxRate: null,
        phones: [{ priceCents: cents(60000) }, { priceCents: null }],
      }),
    ).toThrow(/10000 cents more/)
  })

  it('handles a $0 batch (free phones)', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(0),
      currency: 'CAD',
      fxRate: null,
      phones: unpriced(3),
    })
    expect(result).toEqual([0, 0, 0])
  })

  it('handles a single-phone batch', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(40000),
      currency: 'CAD',
      fxRate: null,
      phones: unpriced(1),
    })
    expect(result).toEqual([40000])
  })

  it('handles a single priced phone matching the total', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(40000),
      currency: 'CAD',
      fxRate: null,
      phones: [{ priceCents: cents(40000) }],
    })
    expect(result).toEqual([40000])
  })

  it('splits fewer cents than phones: 2 cents over 3 phones -> 1 / 1 / 0', () => {
    const result = splitPhoneBatchCost({
      totalPaidCents: cents(2),
      currency: 'CAD',
      fxRate: null,
      phones: unpriced(3),
    })
    expect(result).toEqual([1, 1, 0])
  })

  it('rejects an empty batch', () => {
    expect(() =>
      splitPhoneBatchCost({ totalPaidCents: cents(1000), currency: 'CAD', fxRate: null, phones: [] }),
    ).toThrow(/non-empty/)
  })

  it('rejects a negative total', () => {
    expect(() =>
      splitPhoneBatchCost({ totalPaidCents: cents(-1), currency: 'CAD', fxRate: null, phones: unpriced(2) }),
    ).toThrow(/non-negative integer/)
  })

  it('rejects a fractional total', () => {
    expect(() =>
      splitPhoneBatchCost({ totalPaidCents: 100.5 as never, currency: 'CAD', fxRate: null, phones: unpriced(2) }),
    ).toThrow(/non-negative integer/)
  })

  it('rejects a negative phone price', () => {
    expect(() =>
      splitPhoneBatchCost({
        totalPaidCents: cents(1000),
        currency: 'CAD',
        fxRate: null,
        phones: [{ priceCents: cents(-100) }, { priceCents: null }],
      }),
    ).toThrow(/non-negative integer/)
  })

  it('rejects a fractional phone price', () => {
    expect(() =>
      splitPhoneBatchCost({
        totalPaidCents: cents(1000),
        currency: 'CAD',
        fxRate: null,
        phones: [{ priceCents: 100.5 as never }, { priceCents: null }],
      }),
    ).toThrow(/non-negative integer/)
  })

  it('rejects a USD batch with no fxRate', () => {
    expect(() =>
      splitPhoneBatchCost({ totalPaidCents: cents(1000), currency: 'USD', fxRate: null, phones: unpriced(2) }),
    ).toThrow(/fxRate/)
  })

  describe('USD conversion', () => {
    it('converts $1,000 USD at 1.38 so donors sum to exactly $1,380.00 CAD', () => {
      const result = splitPhoneBatchCost({
        totalPaidCents: cents(100000),
        currency: 'USD',
        fxRate: 1.38,
        phones: unpriced(3),
      })
      expect(sum(result)).toBe(138000)
    })

    it('splits a priced USD phone proportionally in CAD, not at its own direct conversion', () => {
      // Paid-currency split is exact ($50/$25/$25 of $100), so the CAD
      // split must land in that same 2:1:1 proportion of the one
      // converted total — not three independently-rounded conversions.
      const result = splitPhoneBatchCost({
        totalPaidCents: cents(10000),
        currency: 'USD',
        fxRate: 1.33,
        phones: [{ priceCents: cents(5000) }, { priceCents: null }, { priceCents: null }],
      })
      const totalCAD = Math.round(10000 * 1.33)
      expect(sum(result)).toBe(totalCAD)
      expect(result[0]).toBeGreaterThan(result[1])
      expect(result[1]).toBe(result[2])
    })

    it('handles a $0 USD batch', () => {
      const result = splitPhoneBatchCost({
        totalPaidCents: cents(0),
        currency: 'USD',
        fxRate: 1.35,
        phones: unpriced(2),
      })
      expect(result).toEqual([0, 0])
    })
  })

  it('sweeps a range of totals, rates and phone counts: the CAD sum always equals the once-rounded converted total', () => {
    const totals = [0, 1, 2, 7, 99, 1000, 12345, 999999]
    const rates = [1, 1.01, 1.25, 1.3333, 1.38, 1.4999, 2.0]
    const counts = [1, 2, 3, 5, 7, 13]

    for (const total of totals) {
      for (const rate of rates) {
        for (const count of counts) {
          const result = splitPhoneBatchCost({
            totalPaidCents: cents(total),
            currency: 'USD',
            fxRate: rate,
            phones: unpriced(count),
          })
          const expectedTotalCAD = Math.round(total * rate)
          expect(sum(result)).toBe(expectedTotalCAD)
          for (const share of result) {
            expect(share).toBeGreaterThanOrEqual(0)
            expect(Number.isInteger(share)).toBe(true)
          }
        }
      }
    }
  })
})
