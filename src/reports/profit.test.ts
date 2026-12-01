import { describe, expect, it } from 'vitest'
import { cents } from '../types'
import type { Cents } from '../types'
import { netCostSharesByLine } from './aggregations'
import {
  ProfitReconciliationError,
  WALK_IN_SUPPLIER_LABEL,
  buildSaleLines,
  byBatch,
  bySupplier,
  byModelGrade,
  centsToDollars,
  csvCell,
  figureColumns,
  groupColumns,
  localVsExport,
  phoneParts,
  phoneProfitRows,
  reconcileProfit,
  toCsv,
} from './profit'
import type { BuyerInput, OrderCostInput, OrderInput, PartInput, PhoneInput, ReturnInput, SkuTypeInput } from './profit'

const c = (n: number): Cents => cents(n)
const day = (s: string) => new Date(`${s}T12:00:00Z`)

function phone(overrides: Partial<PhoneInput> & { donorId: string }): PhoneInput {
  return {
    model: 'IP17PM',
    condition: 'A',
    status: 'tornDown',
    purchaseDate: day('2026-11-19'),
    source: 'china',
    supplierId: 'ali',
    batchId: 'batch1',
    purchaseCost: c(40000),
    resoldPrice: null,
    ...overrides,
  }
}

function part(itemId: string, donorId: string, status: PartInput['status'], allocatedCost: number, skuCode = 'MS-SCRN-IP17PM-A-PULL'): PartInput {
  return { itemId, donorId, skuCode, status, allocatedCost: c(allocatedCost) }
}

const BUYERS: BuyerInput[] = [
  { buyerId: 'local', name: 'Brampton Repairs', country: 'CA' },
  { buyerId: 'dubai', name: 'Dubai Parts', country: 'AE' },
]

const SKUS: SkuTypeInput[] = [
  { skuCode: 'MS-SCRN-IP17PM-A-PULL', partType: 'SCRN' },
  { skuCode: 'MS-BATT-IP17PM-A-PULL', partType: 'BATT' },
  { skuCode: 'MS-CAMR-IP17PM-A-PULL', partType: 'CAMR' },
  { skuCode: 'ACC-CABL-USBC', kind: 'accessory', category: 'CABL' },
]

// Phone #2 — 3 parts: screen sold locally, battery sold overseas on a mixed
// order with $30 shipping, camera still on the shelf.
function phoneTwo() {
  const phones = [phone({ donorId: 'p2' })]
  const parts = [
    part('scrn', 'p2', 'sold', 20000, 'MS-SCRN-IP17PM-A-PULL'),
    part('batt', 'p2', 'sold', 8000, 'MS-BATT-IP17PM-A-PULL'),
    part('camr', 'p2', 'inStock', 12000, 'MS-CAMR-IP17PM-A-PULL'),
  ]
  const orders: OrderInput[] = [
    {
      orderId: 'o1',
      buyerId: 'local',
      status: 'confirmed',
      confirmedAt: day('2026-11-25'),
      buyerCountry: 'CA',
      lines: [{ itemId: 'scrn', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(35000), unitCost: c(20000) }],
    },
    {
      orderId: 'o2',
      buyerId: 'dubai',
      status: 'paid',
      confirmedAt: day('2026-11-26'),
      buyerCountry: 'AE',
      lines: [
        { itemId: 'batt', skuCode: 'MS-BATT-IP17PM-A-PULL', qty: 1, unitPrice: c(9000), unitCost: c(8000) },
        { skuCode: 'ACC-CABL-USBC', qty: 3, unitPrice: c(1000), unitCost: c(300) },
      ],
    },
  ]
  const costs: OrderCostInput[] = [{ orderId: 'o2', amountCAD: c(3000) }]
  return { phones, parts, orders, costs }
}

describe('per-phone profit', () => {
  it('phone with 3 parts, 2 sold (one local, one overseas with $30 shipping on a mixed order), 1 on the shelf', () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const lines = buildSaleLines(orders, [], costs, BUYERS)
    const [row] = phoneProfitRows(phones, parts, lines)

    // $30 split 9000 : 3000 between the battery and the accessory line.
    expect(row.revenue).toBe(44000)
    expect(row.saleCosts).toBe(2250)
    expect(row.profit).toBe(44000 - 2250 - 40000)
    expect(row.onShelf).toBe(12000)
    expect(row.recoveredPct).toBeCloseTo(1.1)
    expect(row.scrappedParts).toBe(0)
    expect(row.partsSold).toBe(2)
    expect(row.profit).toBeGreaterThan(0)
  })

  it('a phone with nothing sold yet is not a loss without context: cost is all still on the shelf', () => {
    const phones = [phone({ donorId: 'p9' })]
    const parts = [part('a', 'p9', 'inStock', 25000), part('b', 'p9', 'inStock', 15000)]
    const [row] = phoneProfitRows(phones, parts, [])
    expect(row.profit).toBe(-40000)
    expect(row.onShelf).toBe(40000)
    expect(row.revenue).toBe(0)
  })

  it('resold whole: profit = resold price − cost, no parts', () => {
    const phones = [phone({ donorId: 'w', status: 'resoldWhole', resoldPrice: c(52000) })]
    const [row] = phoneProfitRows(phones, [], [])
    expect(row.revenue).toBe(52000)
    expect(row.resaleRevenue).toBe(52000)
    expect(row.partsRevenue).toBe(0)
    expect(row.profit).toBe(12000)
    expect(row.partsTotal).toBe(0)
  })

  it('ignores a resoldPrice on a phone that is not resoldWhole', () => {
    const [row] = phoneProfitRows([phone({ donorId: 'x', status: 'intact', resoldPrice: c(52000) })], [], [])
    expect(row.revenue).toBe(0)
  })

  it('a scrapped part is counted, and with its $0 allocated cost profit does not move', () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const lines = buildSaleLines(orders, [], costs, BUYERS)
    const [before] = phoneProfitRows(phones, parts, lines)
    const [after] = phoneProfitRows(phones, [...parts, part('frame', 'p2', 'scrapped', 0)], lines)
    expect(after.scrappedParts).toBe(1)
    expect(after.profit).toBe(before.profit)
    expect(after.onShelf).toBe(before.onShelf)
  })

  it('restocked return: the sale drops out and the part is back on the shelf', () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const returns: ReturnInput[] = [
      { orderId: 'o1', lines: [{ itemId: 'scrn', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, disposition: 'restock', unitPrice: c(35000) }] },
    ]
    const restockedParts = parts.map((p) => (p.itemId === 'scrn' ? { ...p, status: 'inStock' as const } : p))
    const lines = buildSaleLines(orders, returns, costs, BUYERS)
    const [row] = phoneProfitRows(phones, restockedParts, lines)
    expect(row.revenue).toBe(9000)
    expect(row.onShelf).toBe(12000 + 20000)
    const scrnLine = lines.find((l) => l.itemId === 'scrn')!
    expect(scrnLine.revenue).toBe(0)
    expect(scrnLine.cost).toBe(0)
  })

  it('written-off return: revenue drops by the refund, cost stays, part is not back on the shelf', () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const returns: ReturnInput[] = [
      { orderId: 'o1', lines: [{ itemId: 'scrn', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, disposition: 'writeOff', unitPrice: c(35000) }] },
    ]
    const returnedParts = parts.map((p) => (p.itemId === 'scrn' ? { ...p, status: 'returned' as const } : p))
    const lines = buildSaleLines(orders, returns, costs, BUYERS)
    const [row] = phoneProfitRows(phones, returnedParts, lines)
    expect(row.revenue).toBe(44000 - 35000)
    expect(row.onShelf).toBe(12000)
    expect(lines.find((l) => l.itemId === 'scrn')!.cost).toBe(20000)
  })

  it('a part sold, restocked, then resold counts its revenue exactly once', () => {
    const phones = [phone({ donorId: 'p' })]
    const parts = [part('s', 'p', 'sold', 40000)]
    const orders: OrderInput[] = [
      { orderId: 'a', buyerId: 'local', status: 'confirmed', confirmedAt: day('2026-11-20'), buyerCountry: 'CA', lines: [{ itemId: 's', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(30000), unitCost: c(40000) }] },
      { orderId: 'b', buyerId: 'dubai', status: 'confirmed', confirmedAt: day('2026-11-28'), buyerCountry: 'AE', lines: [{ itemId: 's', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(32000), unitCost: c(40000) }] },
    ]
    const returns: ReturnInput[] = [{ orderId: 'a', lines: [{ itemId: 's', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, disposition: 'restock', unitPrice: c(30000) }] }]
    const lines = buildSaleLines(orders, returns, [], BUYERS)
    const [row] = phoneProfitRows(phones, parts, lines)
    expect(row.revenue).toBe(32000)
    const [detail] = phoneParts('p', parts, lines)
    expect(detail.sales).toHaveLength(2)
    expect(detail.lastSale!.buyerName).toBe('Dubai Parts')
    expect(detail.net).toBe(32000 - 40000)
  })

  it('a USD sale uses the CAD figures stored at confirm, never a re-conversion', () => {
    const phones = [phone({ donorId: 'p' })]
    const parts = [part('s', 'p', 'sold', 40000)]
    const usdLine = { itemId: 's', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(41100), unitCost: c(40000), unitPriceOriginal: 30000 }
    const orders: OrderInput[] = [{ orderId: 'u', buyerId: 'dubai', status: 'confirmed', confirmedAt: day('2026-11-27'), buyerCountry: 'AE', lines: [usdLine] }]
    const [row] = phoneProfitRows(phones, parts, buildSaleLines(orders, [], [], BUYERS))
    expect(row.revenue).toBe(41100)
  })

  it('ignores quotes and cancelled orders', () => {
    const phones = [phone({ donorId: 'p' })]
    const parts = [part('s', 'p', 'reserved', 40000)]
    const orders: OrderInput[] = [
      { orderId: 'q', buyerId: 'local', status: 'quoted', confirmedAt: null, lines: [{ itemId: 's', skuCode: 'X', qty: 1, unitPrice: c(50000), unitCost: c(40000) }] },
      { orderId: 'x', buyerId: 'local', status: 'cancelled', confirmedAt: null, lines: [{ itemId: 's', skuCode: 'X', qty: 1, unitPrice: c(50000), unitCost: c(40000) }] },
    ]
    const [row] = phoneProfitRows(phones, parts, buildSaleLines(orders, [], [{ orderId: 'q', amountCAD: c(500) }], BUYERS))
    expect(row.revenue).toBe(0)
    expect(row.saleCosts).toBe(0)
    expect(row.onShelf).toBe(40000)
  })

  it('filters phones by purchase date, inclusive', () => {
    const phones = [phone({ donorId: 'old', purchaseDate: day('2026-10-01') }), phone({ donorId: 'new', purchaseDate: day('2026-11-19') })]
    const rows = phoneProfitRows(phones, [], [], { range: { from: day('2026-11-19'), to: day('2026-11-19') } })
    expect(rows.map((r) => r.donorId)).toEqual(['new'])
  })
})

describe('parts of one phone', () => {
  it('lists every part with sale price, buyer, country, date, cost share and net', () => {
    const { parts, orders, costs } = phoneTwo()
    const details = phoneParts('p2', parts, buildSaleLines(orders, [], costs, BUYERS))
    const batt = details.find((d) => d.itemId === 'batt')!
    expect(batt.lastSale!.buyerName).toBe('Dubai Parts')
    expect(batt.lastSale!.country).toBe('AE')
    expect(batt.revenue).toBe(9000)
    expect(batt.costShare).toBe(2250)
    expect(batt.net).toBe(9000 - 2250 - 8000)
    const camr = details.find((d) => d.itemId === 'camr')!
    expect(camr.lastSale).toBeNull()
    expect(camr.net).toBeNull()
  })
})

describe('groupings', () => {
  it('walk-in phones (no supplier) group under "Walk-in / unknown", single intakes under no batch', () => {
    const phones = [
      phone({ donorId: 'a', supplierId: 'ali', batchId: 'b1' }),
      phone({ donorId: 'b', supplierId: '', batchId: '' }),
      phone({ donorId: 'c', supplierId: '', batchId: '' }),
    ]
    const rows = phoneProfitRows(phones, [], [])
    const suppliers = bySupplier(rows, new Map([['ali', 'Ali Wholesale']]))
    expect(suppliers.map((s) => [s.label, s.phones]).sort()).toEqual([
      ['Ali Wholesale', 1],
      [WALK_IN_SUPPLIER_LABEL, 2],
    ])
    const batches = byBatch(rows, new Map([['b1', 'Ali Wholesale · Nov 19']]))
    expect(batches.find((b) => b.key === '')!.phones).toBe(2)
  })

  it('model × grade pools by dollars, never averaging per-phone ratios', () => {
    // One cheap phone with a lucky sale and one expensive phone with a poor
    // one: the per-phone average would be (3.0 + 0.5) / 2 = 1.75; pooled
    // is (300 + 400) / (100 + 800) ≈ 0.778.
    const phones = [phone({ donorId: 'cheap', purchaseCost: c(10000) }), phone({ donorId: 'dear', purchaseCost: c(80000) })]
    const parts = [part('x', 'cheap', 'sold', 10000), part('y', 'dear', 'sold', 80000)]
    const orders: OrderInput[] = [
      { orderId: 'o', buyerId: 'local', status: 'confirmed', confirmedAt: day('2026-11-25'), buyerCountry: 'CA', lines: [
        { itemId: 'x', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(30000), unitCost: c(10000) },
        { itemId: 'y', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(40000), unitCost: c(80000) },
      ] },
    ]
    const rows = phoneProfitRows(phones, parts, buildSaleLines(orders, [], [], BUYERS))
    const [group] = byModelGrade(rows, (m) => m)
    expect(group.recoveredPct).toBeCloseTo(70000 / 90000)
    expect(group.avgCostPerPhone).toBe(45000)
  })
})

describe('teardown labour (report-time only)', () => {
  it('$0 hides the labour columns', () => {
    expect(figureColumns(false).map((col) => col.key)).not.toContain('labour')
    expect(figureColumns(true).map((col) => col.key)).toEqual(expect.arrayContaining(['labour', 'profitAfterLabour']))
  })

  it('$10 subtracts $10 per torn-down phone in "profit after labour" only, and changes no stored number', () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const allPhones = [...phones, phone({ donorId: 'intact', status: 'intact' })]
    const snapshot = JSON.stringify({ allPhones, parts, orders, costs })
    const lines = buildSaleLines(orders, [], costs, BUYERS)

    const without = phoneProfitRows(allPhones, parts, lines)
    const withLabour = phoneProfitRows(allPhones, parts, lines, { labourPerPhone: c(1000) })

    const torn = withLabour.find((r) => r.donorId === 'p2')!
    expect(torn.labour).toBe(1000)
    expect(torn.profit).toBe(without.find((r) => r.donorId === 'p2')!.profit)
    expect(torn.profitAfterLabour).toBe(torn.profit - 1000)
    expect(withLabour.find((r) => r.donorId === 'intact')!.labour).toBe(0)
    expect(JSON.stringify({ allPhones, parts, orders, costs })).toBe(snapshot)
  })
})

describe('buyer country', () => {
  it('uses the snapshot; a later buyer correction does not move the sale', () => {
    const order: OrderInput = { orderId: 'o', buyerId: 'dubai', status: 'confirmed', confirmedAt: day('2026-11-25'), buyerCountry: 'AE', lines: [{ skuCode: 'ACC-CABL-USBC', qty: 1, unitPrice: c(1000), unitCost: c(300) }] }
    const corrected: BuyerInput[] = [{ buyerId: 'dubai', name: 'Dubai Parts', country: 'CA' }]
    const [line] = buildSaleLines([order], [], [], corrected)
    expect(line.country).toBe('AE')
    expect(line.countryEstimated).toBe(false)
  })

  it('an old order without the snapshot falls back to the buyer, marked estimated', () => {
    const order: OrderInput = { orderId: 'o', buyerId: 'dubai', status: 'confirmed', confirmedAt: day('2026-01-05'), lines: [{ skuCode: 'ACC-CABL-USBC', qty: 1, unitPrice: c(1000), unitCost: c(300) }] }
    const [line] = buildSaleLines([order], [], [], BUYERS)
    expect(line.country).toBe('AE')
    expect(line.countryEstimated).toBe(true)
    const report = localVsExport([line], SKUS, new Set())
    expect(report.export.estimated).toBe(true)
    expect(report.byCountry[0].estimated).toBe(true)
  })
})

describe('local vs export', () => {
  it('splits by buyer country, per part type, serialized and bulk alike, with net margin after sale costs', () => {
    const { orders, costs } = phoneTwo()
    const report = localVsExport(buildSaleLines(orders, [], costs, BUYERS), SKUS, new Set(['scrn', 'batt', 'camr']))
    expect(report.local.revenue).toBe(35000)
    expect(report.local.netMargin).toBe(35000 - 20000)
    expect(report.export.revenue).toBe(9000 + 3000)
    expect(report.export.cost).toBe(8000 + 900)
    expect(report.export.saleCosts).toBe(3000)
    expect(report.export.netMargin).toBe(12000 - 8900 - 3000)
    expect(report.byCountry.map((r) => r.country)).toEqual(['CA', 'AE'])
    const scrn = report.byPartType.find((t) => t.partType === 'SCRN')!
    expect(scrn.local.revenue).toBe(35000)
    expect(scrn.export.revenue).toBe(0)
    expect(report.byPartType.find((t) => t.partType === 'ACC-CABL')!.export.units).toBe(3)
    expect(report.phoneDerivedRevenue).toBe(44000)
  })

  it('filters by sale date', () => {
    const { orders, costs } = phoneTwo()
    const report = localVsExport(buildSaleLines(orders, [], costs, BUYERS), SKUS, new Set(), { from: day('2026-11-26'), to: null })
    expect(report.local.revenue).toBe(0)
    expect(report.export.revenue).toBe(12000)
  })
})

describe('split discount line (two lines, same SKU)', () => {
  it('counts each line once and consumes a return FIFO across them, never twice', () => {
    const order: OrderInput = {
      orderId: 's',
      buyerId: 'local',
      status: 'confirmed',
      confirmedAt: day('2026-11-25'),
      buyerCountry: 'CA',
      lines: [
        { skuCode: 'ACC-CABL-USBC', qty: 2, unitPrice: c(333), unitCost: c(100) },
        { skuCode: 'ACC-CABL-USBC', qty: 1, unitPrice: c(334), unitCost: c(100) },
      ],
    }
    const returns: ReturnInput[] = [{ orderId: 's', lines: [{ skuCode: 'ACC-CABL-USBC', qty: 1, disposition: 'restock', unitPrice: c(334) }] }]
    const lines = buildSaleLines([order], returns, [{ orderId: 's', amountCAD: c(100) }], BUYERS)
    expect(lines).toHaveLength(2)
    expect(lines[0].revenue).toBe(666)
    expect(lines[1].revenue).toBe(0) // the 334 unit came back
    expect(lines[1].cost).toBe(0)
    expect(lines[0].costShare + lines[1].costShare).toBe(100)
  })

  it('fails loudly when a return exceeds what the order sold', () => {
    const order: OrderInput = { orderId: 's', buyerId: 'local', status: 'confirmed', confirmedAt: day('2026-11-25'), lines: [{ skuCode: 'ACC-CABL-USBC', qty: 1, unitPrice: c(500), unitCost: c(100) }] }
    expect(() =>
      buildSaleLines([order], [{ orderId: 's', lines: [{ skuCode: 'ACC-CABL-USBC', qty: 2, disposition: 'restock', unitPrice: c(500) }] }], [], BUYERS),
    ).toThrow(/exceeds/)
  })
})

describe('sale-cost shares', () => {
  it('match netCostSharesByLine exactly — one split, re-keyed', () => {
    const { orders, costs } = phoneTwo()
    const lines = buildSaleLines(orders, [], costs, BUYERS)
    const legacy = netCostSharesByLine(orders, costs)
    expect(lines.find((l) => l.itemId === 'batt')!.costShare).toBe(legacy.get('batt'))
    expect(lines.find((l) => l.key === 'o2#1')!.costShare).toBe(legacy.get('o2#1'))
  })
})

// A seeded dataset with CAD and USD, mixed orders, both kinds of return, a
// split discount line, walk-in and batch phones, a resold-whole phone.
function seededDataset() {
  const phones: PhoneInput[] = [
    phone({ donorId: 'p1', supplierId: 'ali', batchId: 'b1', purchaseCost: c(40000) }),
    phone({ donorId: 'p2', supplierId: 'ali', batchId: 'b1', purchaseCost: c(38000), condition: 'B' }),
    phone({ donorId: 'p3', supplierId: 'kim', batchId: 'b2', purchaseCost: c(25000), model: 'IP14P' }),
    phone({ donorId: 'p4', supplierId: '', batchId: '', purchaseCost: c(18000), source: 'trade-in' }),
    phone({ donorId: 'p5', supplierId: 'kim', batchId: 'b2', purchaseCost: c(30000), status: 'resoldWhole', resoldPrice: c(33500) }),
  ]
  const parts: PartInput[] = [
    part('p1a', 'p1', 'sold', 25000, 'MS-SCRN-IP17PM-A-PULL'),
    part('p1b', 'p1', 'sold', 15000, 'MS-BATT-IP17PM-A-PULL'),
    part('p2a', 'p2', 'inStock', 20000, 'MS-SCRN-IP17PM-A-PULL'), // restocked after a return
    part('p2b', 'p2', 'returned', 18000, 'MS-BATT-IP17PM-A-PULL'), // written off
    part('p3a', 'p3', 'sold', 25000, 'MS-SCRN-IP17PM-A-PULL'),
    part('p3b', 'p3', 'scrapped', 0, 'MS-CAMR-IP17PM-A-PULL'),
    part('p4a', 'p4', 'reserved', 18000, 'MS-SCRN-IP17PM-A-PULL'),
  ]
  const orders: OrderInput[] = [
    // CAD, mixed serialized + bulk, with a split discount line.
    { orderId: 'o1', buyerId: 'local', status: 'confirmed', confirmedAt: day('2026-11-21'), buyerCountry: 'CA', lines: [
      { itemId: 'p1a', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(31999), unitCost: c(25000) },
      { skuCode: 'ACC-CABL-USBC', qty: 2, unitPrice: c(733), unitCost: c(200) },
      { skuCode: 'ACC-CABL-USBC', qty: 1, unitPrice: c(734), unitCost: c(200) },
      { itemId: 'p2a', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(29000), unitCost: c(20000) },
    ] },
    // USD (stored CAD), export, shipping + fee.
    { orderId: 'o2', buyerId: 'dubai', status: 'paid', confirmedAt: day('2026-11-22'), buyerCountry: 'AE', lines: [
      { itemId: 'p1b', skuCode: 'MS-BATT-IP17PM-A-PULL', qty: 1, unitPrice: c(17777), unitCost: c(15000) },
      { itemId: 'p2b', skuCode: 'MS-BATT-IP17PM-A-PULL', qty: 1, unitPrice: c(16333), unitCost: c(18000) },
      { itemId: 'p3a', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(30001), unitCost: c(25000) },
    ] },
    // Pre-snapshot order, bulk only.
    { orderId: 'o3', buyerId: 'dubai', status: 'shipped', confirmedAt: day('2026-06-01'), lines: [
      { skuCode: 'ACC-CABL-USBC', qty: 5, unitPrice: c(650), unitCost: c(200) },
    ] },
    // A quote with a cost on it must not count anywhere.
    { orderId: 'q', buyerId: 'local', status: 'quoted', confirmedAt: null, lines: [
      { itemId: 'p4a', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, unitPrice: c(26000), unitCost: c(18000) },
    ] },
  ]
  const returns: ReturnInput[] = [
    { orderId: 'o1', lines: [{ itemId: 'p2a', skuCode: 'MS-SCRN-IP17PM-A-PULL', qty: 1, disposition: 'restock', unitPrice: c(29000) }] },
    { orderId: 'o2', lines: [{ itemId: 'p2b', skuCode: 'MS-BATT-IP17PM-A-PULL', qty: 1, disposition: 'writeOff', unitPrice: c(16333) }] },
    { orderId: 'o1', lines: [{ skuCode: 'ACC-CABL-USBC', qty: 1, disposition: 'writeOff', unitPrice: c(733) }] },
  ]
  const costs: OrderCostInput[] = [
    { orderId: 'o1', amountCAD: c(1499) },
    { orderId: 'o2', amountCAD: c(3000) },
    { orderId: 'o2', amountCAD: c(457) },
    { orderId: 'o2', amountCAD: c(-100) }, // a correction entry
    { orderId: 'q', amountCAD: c(999) },
  ]
  return { phones, parts, orders, returns, costs }
}

describe('reconciliation', () => {
  function build() {
    const d = seededDataset()
    const saleLines = buildSaleLines(d.orders, d.returns, d.costs, BUYERS)
    const phoneRows = phoneProfitRows(d.phones, d.parts, saleLines, { labourPerPhone: c(1000) })
    const groupings = [
      bySupplier(phoneRows, new Map([['ali', 'Ali Wholesale'], ['kim', 'Kim Trading']])),
      byBatch(phoneRows, new Map()),
      byModelGrade(phoneRows, (m) => m),
    ]
    const localExport = localVsExport(saleLines, SKUS, new Set(d.parts.map((p) => p.itemId)))
    return { ...d, saleLines, phoneRows, groupings, localExport }
  }

  it('every cross-report sum holds on a seeded CAD/USD dataset with mixed orders, returns and a split line', () => {
    const b = build()
    expect(() => reconcileProfit(b)).not.toThrow()
    // Spot-check the identities explicitly, not just "didn't throw".
    const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
    const phoneRevenue = sum(b.phoneRows.map((r) => r.revenue))
    for (const groups of b.groupings) expect(sum(groups.map((g) => g.revenue))).toBe(phoneRevenue)
    expect(sum(b.phoneRows.map((r) => r.partsRevenue))).toBe(b.localExport.phoneDerivedRevenue)
    expect(sum(b.phoneRows.map((r) => r.cost))).toBe(sum(b.phones.map((p) => p.purchaseCost)))
    expect(sum(b.saleLines.map((l) => l.costShare))).toBe(1499 + 3000 + 457 - 100)
  })

  it('fails loudly when a sale is counted twice', () => {
    const b = build()
    const doubled = { ...b, phoneRows: b.phoneRows.map((r, i) => (i === 0 ? { ...r, partsRevenue: cents(r.partsRevenue * 2) } : r)) }
    expect(() => reconcileProfit(doubled)).toThrow(ProfitReconciliationError)
  })

  it('fails loudly when a cost share is dropped', () => {
    const b = build()
    expect(() => reconcileProfit({ ...b, saleLines: b.saleLines.slice(1) })).toThrow(ProfitReconciliationError)
  })

  it('fails loudly when a grouping loses a phone', () => {
    const b = build()
    expect(() => reconcileProfit({ ...b, groupings: [b.groupings[0].slice(1)] })).toThrow(ProfitReconciliationError)
  })
})

describe('CSV', () => {
  it('cents → dollars exactly, including negatives and sub-dollar amounts', () => {
    expect(centsToDollars(0)).toBe('0.00')
    expect(centsToDollars(5)).toBe('0.05')
    expect(centsToDollars(-5)).toBe('-0.05')
    expect(centsToDollars(123456789)).toBe('1234567.89')
    expect(centsToDollars(-40000)).toBe('-400.00')
  })

  it('no rounding drift: the CSV money cells sum to the exact cent totals', () => {
    const amounts = [1, 2, 3, 10, 33, 67, 99, 101, 999, 1001, 333333]
    const cellsTotalCents = amounts.map(centsToDollars).reduce((s, d) => {
      const [whole, frac] = d.split('.')
      return s + Number(whole) * 100 + Number(frac)
    }, 0)
    expect(cellsTotalCents).toBe(amounts.reduce((s, a) => s + a, 0))
  })

  it("each row's CSV cells are exactly the screen's values for the same columns", () => {
    const { phones, parts, orders, costs } = phoneTwo()
    const rows = bySupplier(phoneProfitRows(phones, parts, buildSaleLines(orders, [], costs, BUYERS)), new Map([['ali', 'Ali, "Wholesale"']]))
    const columns = groupColumns('Supplier', false)
    const csv = toCsv(columns, rows)
    const [header, line] = csv.trim().split('\r\n')
    expect(header).toBe(columns.map((col) => col.header).join(','))
    expect(line.startsWith('"Ali, ""Wholesale"""')).toBe(true)
    expect(line).toContain(',400.00,440.00,22.50,17.50,')
    expect(line).toContain(',110.0%,120.00,0,')
    for (const col of columns) {
      if (col.kind === 'money') expect(csvCell(col, rows[0])).toBe(centsToDollars(col.value(rows[0]) as number))
    }
  })
})
