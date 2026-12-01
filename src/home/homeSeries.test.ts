import { describe, expect, it } from 'vitest'
import {
  dayBuckets,
  daysAgo,
  greeting,
  intactByDay,
  pctChange,
  salesByDay,
  sparkPoints,
  stockValueByDay,
} from './homeSeries'

const NOW = new Date(2026, 10, 30, 15, 0)
const d = (daysBack: number, hour = 12) => new Date(2026, 10, 30 - daysBack, hour)

describe('dayBuckets', () => {
  it('returns local days oldest first, ending today', () => {
    const b = dayBuckets(3, NOW)
    expect(b).toHaveLength(3)
    expect(new Date(b[2].fromMs)).toEqual(new Date(2026, 10, 30))
    expect(new Date(b[0].fromMs)).toEqual(new Date(2026, 10, 28))
    expect(b[0].toMs).toBe(b[1].fromMs)
  })
})

describe('salesByDay', () => {
  it('sums totals and counts per day, skipping unconfirmed and out-of-range sales', () => {
    const b = dayBuckets(3, NOW)
    const { totals, counts } = salesByDay(
      [
        { confirmedAt: d(0, 9), total: 1000 },
        { confirmedAt: d(0, 14), total: 250 },
        { confirmedAt: d(2), total: 99 },
        { confirmedAt: d(5), total: 5000 },
        { confirmedAt: null, total: 7000 },
      ],
      b,
    )
    expect(totals).toEqual([99, 0, 1250])
    expect(counts).toEqual([1, 0, 2])
  })

  it('counts a sale at exactly midnight in the day it starts', () => {
    const b = dayBuckets(2, NOW)
    expect(salesByDay([{ confirmedAt: new Date(2026, 10, 30), total: 5 }], b).totals).toEqual([0, 5])
  })
})

describe('stockValueByDay', () => {
  it('ends at the current value and walks the ledger backwards', () => {
    const b = dayBuckets(3, NOW)
    const values = stockValueByDay(
      10000,
      [
        { at: d(0), qty: 2, unitCost: 500 }, // +1000 today
        { at: d(1), qty: -1, unitCost: 300 }, // -300 yesterday
        { at: d(9), qty: 50, unitCost: 100 }, // outside the window, ignored
      ],
      b,
    )
    expect(values).toEqual([9300, 9000, 10000])
  })

  it('is flat with no movements', () => {
    expect(stockValueByDay(42, [], dayBuckets(4, NOW))).toEqual([42, 42, 42, 42])
  })
})

describe('intactByDay', () => {
  it('counts phones bought and not yet torn down at the end of each day', () => {
    const b = dayBuckets(3, NOW)
    const counts = intactByDay(
      [
        { purchaseDate: d(5), leftIntactAt: null },
        { purchaseDate: d(5), leftIntactAt: d(1) },
        { purchaseDate: d(0), leftIntactAt: null },
      ],
      b,
    )
    expect(counts).toEqual([2, 1, 2])
  })
})

describe('pctChange', () => {
  it('compares with the prior value', () => {
    expect(pctChange(118, 100)).toBeCloseTo(18)
    expect(pctChange(50, 100)).toBeCloseTo(-50)
  })
  it('is null with no prior to compare against', () => {
    expect(pctChange(10, 0)).toBeNull()
  })
})

describe('sparkPoints', () => {
  it('spans the full width and keeps every point inside the box', () => {
    const pts = sparkPoints([1, 5, 3], 200, 28).split(' ').map((p) => p.split(',').map(Number))
    expect(pts[0][0]).toBe(0)
    expect(pts[2][0]).toBe(200)
    for (const [, y] of pts) {
      expect(y).toBeGreaterThanOrEqual(2)
      expect(y).toBeLessThanOrEqual(26)
    }
    expect(pts[1][1]).toBeLessThan(pts[0][1]) // the max draws highest
  })
  it('draws a flat midline for constant values and nothing for none', () => {
    expect(sparkPoints([3, 3], 200, 28)).toBe('0,14 200,14')
    expect(sparkPoints([])).toBe('')
  })
})

describe('greeting / daysAgo', () => {
  it('greets by time of day', () => {
    expect(greeting(new Date(2026, 0, 1, 9))).toBe('Good morning')
    expect(greeting(new Date(2026, 0, 1, 15))).toBe('Good afternoon')
    expect(greeting(new Date(2026, 0, 1, 20))).toBe('Good evening')
  })
  it('counts whole days, never negative', () => {
    expect(daysAgo(d(9), NOW)).toBe(9)
    expect(daysAgo(new Date(2027, 0, 1), NOW)).toBe(0)
  })
})
