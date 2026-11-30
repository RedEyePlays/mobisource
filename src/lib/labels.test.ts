import { describe, expect, it } from 'vitest'
import {
  accessoryCategoryLabel,
  buyerTaxStatusLabel,
  donorStatusLabel,
  formatDate,
  formatRelativeDate,
  formatTime,
  gradeLabel,
  modelLabel,
  orderLabel,
  partTypeLabel,
  receiptShippingStatusLabel,
  salesOrderStatusLabel,
  shortId,
  skuKindLabel,
  skuLabel,
  stockItemStatusLabel,
} from './labels'

const ALL_PART_CODES = [
  'SCRN',
  'LOGIC',
  'HOUSASM',
  'HOUS',
  'BGLS',
  'BATT',
  'CAMR',
  'CAMF',
  'CHRG',
  'NFC',
  'SPKR',
  'EARP',
  'PROX',
  'FLSH',
  'TAPT',
]

describe('partTypeLabel', () => {
  it('maps every part code from docs/SCHEMA.md §1 to a non-code label', () => {
    for (const code of ALL_PART_CODES) {
      const label = partTypeLabel(code)
      expect(label).not.toBe(code)
      expect(label.length).toBeGreaterThan(0)
    }
  })

  it('falls back to the raw code for an unknown part type', () => {
    expect(partTypeLabel('ZZZZ')).toBe('ZZZZ')
  })
})

describe('modelLabel', () => {
  it('maps a representative set of model codes', () => {
    expect(modelLabel('IP14P')).toBe('iPhone 14 Pro')
    expect(modelLabel('IP15PM')).toBe('iPhone 15 Pro Max')
    expect(modelLabel('S26U')).toBe('Galaxy S26 Ultra')
    expect(modelLabel('FOLD8')).toBe('Galaxy Z Fold8')
  })

  it('falls back to the raw code for an unknown model', () => {
    expect(modelLabel('NOKIA3310')).toBe('NOKIA3310')
  })
})

describe('status enum labels', () => {
  it('maps every StockItemStatus value', () => {
    for (const s of ['inStock', 'reserved', 'sold', 'scrapped', 'returned']) {
      expect(stockItemStatusLabel(s)).not.toBe(s)
    }
  })

  it('maps every DonorStatus value', () => {
    for (const s of ['intact', 'tornDown', 'resoldWhole']) {
      expect(donorStatusLabel(s)).not.toBe(s)
    }
  })

  it('maps every SalesOrderStatus value', () => {
    for (const s of ['quoted', 'confirmed', 'shipped', 'paid', 'cancelled']) {
      expect(salesOrderStatusLabel(s)).not.toBe(s)
    }
  })

  it('maps every BuyerTaxStatus value', () => {
    for (const s of ['taxable', 'exempt', 'zeroRated']) {
      expect(buyerTaxStatusLabel(s)).not.toBe(s)
    }
  })

  it('maps every ReceiptShippingStatus value', () => {
    for (const s of ['included', 'pending', 'applied']) {
      expect(receiptShippingStatusLabel(s)).not.toBe(s)
    }
  })

  it('maps every AccessoryCategory value', () => {
    for (const s of ['CABL', 'ADPT', 'CASE', 'PROT', 'BATT', 'OTHR']) {
      expect(accessoryCategoryLabel(s)).not.toBe(s)
    }
  })

  it('maps every SkuKind value', () => {
    expect(skuKindLabel('part')).toBe('Part')
    expect(skuKindLabel('accessory')).toBe('Accessory')
  })

  it('falls back to the raw code for an unknown status, rather than crashing', () => {
    expect(stockItemStatusLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(donorStatusLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(salesOrderStatusLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(buyerTaxStatusLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(receiptShippingStatusLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(accessoryCategoryLabel('madeUpStatus')).toBe('madeUpStatus')
    expect(skuKindLabel('madeUpStatus')).toBe('madeUpStatus')
  })
})

describe('gradeLabel', () => {
  it('labels every grade', () => {
    expect(gradeLabel('A')).toBe('Grade A')
    expect(gradeLabel('N')).toBe('New')
  })

  it('falls back to the raw code for an unknown grade', () => {
    expect(gradeLabel('Z')).toBe('Z')
  })
})

describe('skuLabel', () => {
  it('labels a part SKU as "Model · Part · Grade"', () => {
    expect(
      skuLabel({ skuCode: 'MS-SCRN-IP14P-A-PULL', kind: 'part', model: 'IP14P', partType: 'SCRN', grade: 'A' }),
    ).toBe('iPhone 14 Pro · Screen · Grade A')
  })

  it('labels an accessory SKU as "Brand DisplayName"', () => {
    expect(
      skuLabel({
        skuCode: 'MS-ACC-CABL-NEXOM-USBC2M',
        kind: 'accessory',
        brand: 'NEXOM',
        displayName: 'USB-C cable, 2m',
      }),
    ).toBe('NEXOM USB-C cable, 2m')
  })

  it('treats a missing kind as a part', () => {
    expect(skuLabel({ skuCode: 'MS-SCRN-IP14P-A-PULL', model: 'IP14P', partType: 'SCRN', grade: 'A' })).toBe(
      'iPhone 14 Pro · Screen · Grade A',
    )
  })

  it('falls back to the raw skuCode when a required field is missing', () => {
    expect(skuLabel({ skuCode: 'MS-SCRN-IP14P-A-PULL', kind: 'part' })).toBe('MS-SCRN-IP14P-A-PULL')
    expect(skuLabel({ skuCode: 'MS-ACC-CABL-NEXOM-USBC2M', kind: 'accessory' })).toBe('MS-ACC-CABL-NEXOM-USBC2M')
  })
})

describe('formatDate', () => {
  it('omits the year for the current year', () => {
    expect(formatDate(new Date('2026-11-29T12:00:00Z'), new Date('2026-12-01T00:00:00Z'))).toBe('Nov 29')
  })

  it('includes the year for a different year', () => {
    expect(formatDate(new Date('2025-11-29T12:00:00Z'), new Date('2026-12-01T00:00:00Z'))).toBe('Nov 29, 2025')
  })
})

describe('formatTime', () => {
  it('formats 12-hour time with lowercase am/pm, no space', () => {
    expect(formatTime(new Date('2026-11-29T19:45:00'))).toBe('7:45pm')
    expect(formatTime(new Date('2026-11-29T00:05:00'))).toBe('12:05am')
  })
})

describe('formatRelativeDate', () => {
  const now = new Date('2026-11-30T12:00:00Z')

  it('says Today / Yesterday / Tomorrow for adjacent days', () => {
    expect(formatRelativeDate(new Date('2026-11-30T08:00:00Z'), now)).toBe('Today')
    expect(formatRelativeDate(new Date('2026-11-29T08:00:00Z'), now)).toBe('Yesterday')
    expect(formatRelativeDate(new Date('2026-12-01T08:00:00Z'), now)).toBe('Tomorrow')
  })

  it('says "N days ago" within the last week', () => {
    expect(formatRelativeDate(new Date('2026-11-27T08:00:00Z'), now)).toBe('3 days ago')
  })

  it('falls back to a plain date beyond a week', () => {
    expect(formatRelativeDate(new Date('2026-11-01T08:00:00Z'), now)).toBe('Nov 1')
  })
})

describe('shortId', () => {
  it('keeps a short id as-is', () => {
    expect(shortId('walkin')).toBe('walkin')
  })

  it('trims a long id consistently', () => {
    const trimmed = shortId('aB3xQ9fK2mN7pL1z')
    expect(trimmed.startsWith('…')).toBe(true)
    expect(trimmed).toBe('…N7pL1z')
  })
})

describe('orderLabel', () => {
  it('falls back to a trimmed id, since orders carry no sequential number', () => {
    expect(orderLabel('aB3xQ9fK2mN7pL1z')).toBe('…N7pL1z')
  })
})
