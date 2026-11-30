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
