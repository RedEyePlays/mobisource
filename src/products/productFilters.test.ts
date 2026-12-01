import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FILTERS,
  ageTone,
  bulkValueAtCost,
  daysSince,
  filterProducts,
  groupKey,
  isLowStock,
  latestReceives,
  matchesQuery,
  serializedValueAtCost,
} from './productFilters'
import type { Cents, Sku } from '../types'

const c = (n: number) => n as Cents

function sku(overrides: Partial<Sku>): Sku {
  return {
    skuCode: 'X',
    kind: 'part',
    skuNumber: 10000,
    trackingMode: 'serialized',
    listPriceRetail: c(0),
    listPriceTier1: c(0),
    listPriceTier2: c(0),
    listPriceTier3: c(0),
    active: true,
    quickAdd: false,
    ...overrides,
  }
}

const cable = sku({
  skuCode: 'ACC-CABL-NEXOM-USBC1M',
  kind: 'accessory',
  skuNumber: 10031,
  brand: 'NEXOM',
  displayName: 'USB-C cable 1m',
  category: 'CABL',
  barcode: '0123456789012',
  trackingMode: 'bulk',
})
const screen = sku({ skuCode: 'MS-SCRN-IP14P-A-PULL', skuNumber: 10001, partType: 'SCRN', model: 'IP14P', grade: 'A' })
const battery = sku({ skuCode: 'MS-BATT-IP14P-A-AFT', skuNumber: 10005, partType: 'BATT', model: 'IP14P', grade: 'A', trackingMode: 'bulk' })
const powerBank = sku({ skuCode: 'ACC-BATT-X', kind: 'accessory', category: 'BATT', trackingMode: 'bulk', skuNumber: 10050 })
const retired = sku({ skuCode: 'MS-OLD', active: false, skuNumber: 10002 })
const legacyNoKind = { ...sku({ skuCode: 'MS-LEGACY', skuNumber: 10003 }), kind: undefined } as unknown as Sku

const ALL = [cable, screen, battery, powerBank, retired, legacyNoKind]
const label = (s: Sku) => s.displayName ?? s.skuCode

describe('matchesQuery', () => {
  it('matches name, SKU number, code and barcode, case-insensitively', () => {
    expect(matchesQuery(cable, 'NEXOM USB-C cable 1m', 'usb-c')).toBe(true)
    expect(matchesQuery(cable, '', '10031')).toBe(true)
    expect(matchesQuery(cable, '', 'acc-cabl')).toBe(true)
    expect(matchesQuery(cable, '', '0123456789012')).toBe(true)
    expect(matchesQuery(cable, '', 'iphone')).toBe(false)
  })

  it('an empty or blank query matches everything', () => {
    expect(matchesQuery(screen, '', '   ')).toBe(true)
  })
})

describe('groupKey', () => {
  it('keeps an accessory category and a part type with the same code apart', () => {
    expect(groupKey(battery)).toBe('pt:BATT')
    expect(groupKey(powerBank)).toBe('cat:BATT')
  })

  it('reads a doc with no kind as a part', () => {
    expect(groupKey({ ...legacyNoKind, partType: 'SCRN' })).toBe('pt:SCRN')
  })
})

describe('filterProducts', () => {
  const bulk = new Map([
    [cable.skuCode, { qtyOnHand: 84, reorderPoint: 10 }],
    [battery.skuCode, { qtyOnHand: 3, reorderPoint: 5 }],
  ])

  it('defaults to active SKUs only', () => {
    const codes = filterProducts(ALL, DEFAULT_FILTERS, bulk, label).map((s) => s.skuCode)
    expect(codes).not.toContain(retired.skuCode)
    expect(codes).toHaveLength(5)
  })

  it('the Parts / Accessories switch filters by kind, treating a missing kind as part', () => {
    const parts = filterProducts(ALL, { ...DEFAULT_FILTERS, kind: 'part' }, bulk, label).map((s) => s.skuCode)
    expect(parts).toEqual([screen.skuCode, battery.skuCode, legacyNoKind.skuCode])
    const acc = filterProducts(ALL, { ...DEFAULT_FILTERS, kind: 'accessory' }, bulk, label).map((s) => s.skuCode)
    expect(acc).toEqual([cable.skuCode, powerBank.skuCode])
  })

  it('category / part type, model and tracking filters combine', () => {
    expect(filterProducts(ALL, { ...DEFAULT_FILTERS, group: 'pt:BATT' }, bulk, label)).toEqual([battery])
    expect(filterProducts(ALL, { ...DEFAULT_FILTERS, model: 'IP14P', tracking: 'bulk' }, bulk, label)).toEqual([battery])
  })

  it('low stock keeps only bulk SKUs at or under their reorder point', () => {
    expect(filterProducts(ALL, { ...DEFAULT_FILTERS, lowStock: true }, bulk, label)).toEqual([battery])
  })

  it('status inactive shows only retired SKUs; null shows both', () => {
    expect(filterProducts(ALL, { ...DEFAULT_FILTERS, status: 'inactive' }, bulk, label)).toEqual([retired])
    expect(filterProducts(ALL, { ...DEFAULT_FILTERS, status: null }, bulk, label)).toHaveLength(ALL.length)
  })
})

describe('isLowStock', () => {
  it('is false for serialized SKUs and for bulk SKUs never received', () => {
    expect(isLowStock(screen, { qtyOnHand: 0, reorderPoint: 5 })).toBe(false)
    expect(isLowStock(cable, undefined)).toBe(false)
  })

  it('is true at exactly the reorder point', () => {
    expect(isLowStock(cable, { qtyOnHand: 10, reorderPoint: 10 })).toBe(true)
    expect(isLowStock(cable, { qtyOnHand: 11, reorderPoint: 10 })).toBe(false)
  })
})

describe('bulkValueAtCost', () => {
  it('is qty × average landed cost', () => {
    expect(bulkValueAtCost(50, c(420))).toBe(21000)
  })

  it('is 0 with nothing on hand, even with no cost doc', () => {
    expect(bulkValueAtCost(0, undefined)).toBe(0)
  })

  it('is unknown (null), never 0, when stock exists but its cost is missing', () => {
    expect(bulkValueAtCost(3, undefined)).toBeNull()
  })

  it('a single unit is worth exactly its cost', () => {
    expect(bulkValueAtCost(1, c(1)).valueOf()).toBe(1)
  })
})

describe('serializedValueAtCost', () => {
  const costs = new Map([
    ['u1', c(16925)],
    ['u2', c(12180)],
    ['u3', c(4615)],
  ])

  it('sums in-stock units only — a reserved unit is not on the shelf', () => {
    const units = [
      { itemId: 'u1', status: 'inStock' },
      { itemId: 'u2', status: 'inStock' },
      { itemId: 'u3', status: 'reserved' },
    ]
    expect(serializedValueAtCost(units, costs)).toBe(29105)
  })

  it('is 0 with no units and null if an in-stock unit has no cost doc', () => {
    expect(serializedValueAtCost([], costs)).toBe(0)
    expect(serializedValueAtCost([{ itemId: 'zz', status: 'inStock' }], costs)).toBeNull()
  })
})

describe('daysSince / ageTone', () => {
  const day = 86_400_000
  it('floors to whole days and never goes negative', () => {
    expect(daysSince(0, day * 10 + 5)).toBe(10)
    expect(daysSince(day * 2, day)).toBe(0)
    expect(daysSince(null, day)).toBeNull()
  })

  it('warns past 30 days and alarms past 60', () => {
    expect(ageTone(30)).toBe('ok')
    expect(ageTone(31)).toBe('warn')
    expect(ageTone(60)).toBe('warn')
    expect(ageTone(61)).toBe('bad')
  })
})

describe('latestReceives', () => {
  it('returns the newest five, newest first', () => {
    const rows = [1, 7, 3, 9, 5, 2, 8].map((atMs) => ({ ref: `r${atMs}`, atMs }))
    expect(latestReceives(rows).map((r) => r.atMs)).toEqual([9, 8, 7, 5, 3])
  })

  it('handles a single row and an empty list', () => {
    expect(latestReceives([{ ref: 'opening', atMs: 1 }])).toHaveLength(1)
    expect(latestReceives([])).toEqual([])
  })
})
