import { describe, expect, it } from 'vitest'
import { parseOpeningStockRows } from './openingStock'

const row = (skuCode: string, qty: string, unitCost: string) => ({ skuCode, qty, unitCost })

describe('parseOpeningStockRows', () => {
  it('turns 50 cables at $4.20 into 420 cents', () => {
    const r = parseOpeningStockRows([row('CABLE', '50', '4.20')])
    expect(r.ok).toBe(true)
    expect(r.lines).toEqual([{ skuCode: 'CABLE', qty: 50, unitCostCAD: 420 }])
    expect(r.zeroCostSkuCodes).toEqual([])
  })

  it('converts dollars to cents without float drift', () => {
    expect(parseOpeningStockRows([row('A', '1', '0.29')]).lines[0].unitCostCAD).toBe(29)
    expect(parseOpeningStockRows([row('A', '1', '4.1')]).lines[0].unitCostCAD).toBe(410)
    expect(parseOpeningStockRows([row('A', '1', '1005.15')]).lines[0].unitCostCAD).toBe(100515)
    expect(parseOpeningStockRows([row('A', '1', '12')]).lines[0].unitCostCAD).toBe(1200)
  })

  it('never treats a blank cost as $0', () => {
    const r = parseOpeningStockRows([row('A', '5', '')])
    expect(r.ok).toBe(false)
    expect(r.errors[0].unitCost).toMatch(/every line needs a cost/)
    expect(r.lines).toEqual([])
  })

  it('flags an explicit $0 for confirmation instead of rejecting it', () => {
    const r = parseOpeningStockRows([row('A', '5', '4.20'), row('B', '2', '0'), row('C', '1', '0.00')])
    expect(r.ok).toBe(true)
    expect(r.zeroCostSkuCodes).toEqual(['B', 'C'])
  })

  it('rejects negative, fractional-cent and non-numeric costs', () => {
    expect(parseOpeningStockRows([row('A', '1', '-1')]).errors[0].unitCost).toBeDefined()
    expect(parseOpeningStockRows([row('A', '1', '4.205')]).errors[0].unitCost).toMatch(/two decimal/)
    expect(parseOpeningStockRows([row('A', '1', 'abc')]).errors[0].unitCost).toBeDefined()
  })

  it('requires a whole positive qty', () => {
    for (const qty of ['', '0', '-3', '1.5', 'x']) {
      expect(parseOpeningStockRows([row('A', qty, '1')]).errors[0].qty).toBeDefined()
    }
  })

  it('requires a product and rejects the same product twice', () => {
    const r = parseOpeningStockRows([row('', '1', '1'), row('A', '1', '1'), row('A', '2', '1')])
    expect(r.errors[0].skuCode).toMatch(/Pick a product/)
    expect(r.errors[2].skuCode).toMatch(/Already on another row/)
    expect(r.ok).toBe(false)
  })

  it('is not ok with no rows at all', () => {
    expect(parseOpeningStockRows([]).ok).toBe(false)
  })

  it('returns no lines unless every row is valid — all or nothing, like the callable', () => {
    const r = parseOpeningStockRows([row('A', '1', '1'), row('B', '0', '1')])
    expect(r.ok).toBe(false)
    expect(r.lines).toEqual([])
  })
})
