import { describe, expect, it } from 'vitest'
import { skuDescription } from './skuDescription.js'

describe('skuDescription', () => {
  it('describes a part as partType · model · Grade X', () => {
    expect(
      skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP14P-A-PULL', partType: 'SCRN', model: 'IP14P', grade: 'A' }),
    ).toBe('SCRN · IP14P · Grade A')
  })

  it('treats a missing kind as a part (no backfill)', () => {
    expect(
      skuDescription({ skuCode: 'MS-SCRN-IP14P-A-PULL', partType: 'SCRN', model: 'IP14P', grade: 'A' } as never),
    ).toBe('SCRN · IP14P · Grade A')
  })

  it('describes an accessory as brand + displayName', () => {
    expect(
      skuDescription({ kind: 'accessory', skuCode: 'MS-ACC-CABL-NEXOM-USBC1M', brand: 'NEXOM', displayName: 'USB-C cable, 1m' }),
    ).toBe('NEXOM USB-C cable, 1m')
  })

  it('falls back to the skuCode when a part is missing its descriptive fields', () => {
    expect(skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP14P-A-PULL' })).toBe('MS-SCRN-IP14P-A-PULL')
  })

  it('falls back to the skuCode when an accessory has neither brand nor displayName', () => {
    expect(skuDescription({ kind: 'accessory', skuCode: 'MS-ACC-CABL-NEXOM-USBC1M' })).toBe('MS-ACC-CABL-NEXOM-USBC1M')
  })
})

describe('skuDescription — widened grades', () => {
  it('reads an INC part as Incell, not "Grade INC"', () => {
    expect(
      skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP13P-INC', partType: 'SCRN', model: 'IP13P', grade: 'INC' }),
    ).toBe('SCRN · IP13P · Incell')
  })

  it('reads OLED and OEM parts by their names', () => {
    expect(skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP13P-OLED', partType: 'SCRN', model: 'IP13P', grade: 'OLED' })).toBe(
      'SCRN · IP13P · Soft OLED',
    )
    expect(skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP13P-OEM', partType: 'SCRN', model: 'IP13P', grade: 'OEM' })).toBe(
      'SCRN · IP13P · OEM',
    )
  })

  it('still reads a pull as Grade A, and an old five-segment SKU the same way', () => {
    expect(skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP14P-A', partType: 'SCRN', model: 'IP14P', grade: 'A' })).toBe(
      'SCRN · IP14P · Grade A',
    )
    // An older doc still carrying `source` — ignored, not rejected.
    expect(
      skuDescription({ kind: 'part', skuCode: 'MS-SCRN-IP14P-A-PULL', partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL' } as never),
    ).toBe('SCRN · IP14P · Grade A')
  })

  it('reads N as New', () => {
    expect(skuDescription({ kind: 'part', skuCode: 'MS-BATT-IP14P-N', partType: 'BATT', model: 'IP14P', grade: 'N' })).toBe(
      'BATT · IP14P · New',
    )
  })
})
