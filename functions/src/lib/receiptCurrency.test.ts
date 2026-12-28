import { describe, expect, it } from 'vitest'
import {
  receiptAmountToCAD,
  receiptCurrency,
  receiptLineOriginalCost,
  receiptLineUnitCostCAD,
  receiptNeedsFxRate,
} from './receiptCurrency.js'
import { cents, foreignCents } from './types.js'

describe('receiptAmountToCAD', () => {
  it('returns a CAD amount unchanged, with or without a rate', () => {
    expect(receiptAmountToCAD(cents(420), 'CAD', null)).toBe(420)
    expect(receiptAmountToCAD(cents(420), 'CAD', 1.37)).toBe(420)
  })

  it('converts USD at the rate, rounding to the nearest cent exactly as receiving always has', () => {
    expect(receiptAmountToCAD(foreignCents(5000), 'USD', 1.35)).toBe(6750)
    expect(receiptAmountToCAD(foreignCents(300), 'USD', 1.37)).toBe(411) // 411.0000…01
    expect(receiptAmountToCAD(foreignCents(333), 'USD', 1.3725)).toBe(Math.round(333 * 1.3725))
    expect(receiptAmountToCAD(foreignCents(1), 'USD', 1.5)).toBe(2) // 1.5 rounds half up
  })

  it('converts zero to zero in either currency', () => {
    expect(receiptAmountToCAD(cents(0), 'CAD', null)).toBe(0)
    expect(receiptAmountToCAD(foreignCents(0), 'USD', 1.4)).toBe(0)
  })

  it('refuses a USD amount without a positive rate', () => {
    expect(() => receiptAmountToCAD(foreignCents(100), 'USD', null)).toThrow(/fxRate/)
    expect(() => receiptAmountToCAD(foreignCents(100), 'USD', 0)).toThrow(/fxRate/)
    expect(() => receiptAmountToCAD(foreignCents(100), 'USD', -1.3)).toThrow(/fxRate/)
    expect(() => receiptAmountToCAD(foreignCents(100), 'USD', Number.NaN)).toThrow(/fxRate/)
  })

  it('refuses negative and fractional amounts', () => {
    expect(() => receiptAmountToCAD(cents(-1), 'CAD', null)).toThrow(/non-negative integer/)
    expect(() => receiptAmountToCAD(cents(1.5), 'CAD', null)).toThrow(/non-negative integer/)
  })
})

describe('receiptCurrency / receiptLineOriginalCost — legacy fallback', () => {
  it('treats a receipt with no currency field as USD', () => {
    expect(receiptCurrency({})).toBe('USD')
    expect(receiptCurrency({ currency: 'CAD' })).toBe('CAD')
  })

  it('reads a pre-currency line from unitCostUSD', () => {
    expect(receiptLineOriginalCost({}, { unitCostUSD: 5000 })).toEqual({ currency: 'USD', unitCostOriginal: 5000 })
  })

  it('reads a new line from unitCostOriginal, in the receipt currency', () => {
    expect(receiptLineOriginalCost({ currency: 'CAD' }, { unitCostOriginal: 420 })).toEqual({
      currency: 'CAD',
      unitCostOriginal: 420,
    })
    expect(receiptLineOriginalCost({ currency: 'USD' }, { unitCostOriginal: 300 })).toEqual({
      currency: 'USD',
      unitCostOriginal: 300,
    })
  })

  it('fails loudly on a line with no cost at all', () => {
    expect(() => receiptLineOriginalCost({ currency: 'CAD' }, {})).toThrow(/neither/)
  })
})

describe('receiptLineUnitCostCAD', () => {
  it('stores a CAD line as entered, needing no rate', () => {
    expect(receiptLineUnitCostCAD({ currency: 'CAD', fxRate: null }, { unitCostOriginal: 420 })).toBe(420)
  })

  it('gives a legacy USD line and a new USD line the same CAD cost', () => {
    const legacy = receiptLineUnitCostCAD({ fxRate: 1.35 }, { unitCostUSD: 5000 })
    const current = receiptLineUnitCostCAD({ currency: 'USD', fxRate: 1.35 }, { unitCostOriginal: 5000 })
    expect(legacy).toBe(6750)
    expect(current).toBe(legacy)
  })
})

describe('receiptNeedsFxRate', () => {
  it('needs a rate for a USD invoice', () => {
    expect(receiptNeedsFxRate('USD', [])).toBe(true)
  })

  it('needs no rate for an all-CAD receipt', () => {
    expect(receiptNeedsFxRate('CAD', ['CAD', null, undefined])).toBe(false)
  })

  it('needs a rate for a CAD invoice with USD shipping', () => {
    expect(receiptNeedsFxRate('CAD', [null, 'USD'])).toBe(true)
  })
})
