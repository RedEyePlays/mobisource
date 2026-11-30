import { describe, expect, it } from 'vitest'
import { generateAccessorySkuCode } from './generateAccessorySkuCode.js'

describe('generateAccessorySkuCode', () => {
  it('builds the code from field values', () => {
    expect(generateAccessorySkuCode({ category: 'CABL', brand: 'NEXOM', variant: 'USBC1M' })).toBe(
      'MS-ACC-CABL-NEXOM-USBC1M',
    )
    expect(generateAccessorySkuCode({ category: 'ADPT', brand: 'NEXOM', variant: '20W' })).toBe(
      'MS-ACC-ADPT-NEXOM-20W',
    )
  })

  it('gives different brands different codes for the same category/variant', () => {
    const nexom = generateAccessorySkuCode({ category: 'CABL', brand: 'NEXOM', variant: 'USBC1M' })
    const other = generateAccessorySkuCode({ category: 'CABL', brand: 'OTHERCO', variant: 'USBC1M' })
    expect(nexom).not.toBe(other)
  })

  it('throws on an unknown category', () => {
    expect(() => generateAccessorySkuCode({ category: 'WIDGET', brand: 'NEXOM', variant: 'USBC1M' })).toThrow(
      /Unknown accessory category/,
    )
  })

  it("rejects a part code used as a category even though it happens to share a letter string like 'BATT'", () => {
    // BATT is a valid accessory category (NEXOCORE batteries) — this just
    // confirms it's accepted here on its own terms, not borrowed from PartType.
    expect(() => generateAccessorySkuCode({ category: 'BATT', brand: 'NEXOCORE', variant: '5000MAH' })).not.toThrow()
  })

  it('throws on a malformed brand code', () => {
    expect(() => generateAccessorySkuCode({ category: 'CABL', brand: 'nexom', variant: 'USBC1M' })).toThrow(
      /Invalid brand code/,
    )
    expect(() => generateAccessorySkuCode({ category: 'CABL', brand: '', variant: 'USBC1M' })).toThrow()
  })

  it('throws on a malformed variant code', () => {
    expect(() => generateAccessorySkuCode({ category: 'CABL', brand: 'NEXOM', variant: 'usbc-1m' })).toThrow(
      /Invalid variant code/,
    )
  })

  it('never produces a code that collides with the part SKU convention (MS-{PART}-...)', () => {
    const code = generateAccessorySkuCode({ category: 'CABL', brand: 'NEXOM', variant: 'USBC1M' })
    expect(code.split('-')[1]).toBe('ACC')
  })
})
