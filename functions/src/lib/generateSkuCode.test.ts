import { describe, expect, it } from 'vitest'
import { generateSkuCode } from './generateSkuCode.js'

describe('generateSkuCode', () => {
  it('builds a four-segment code, MS-{PART}-{MODEL}-{GRADE}, for every grade', () => {
    const cases: [string, string][] = [
      ['A', 'MS-SCRN-IP13P-A'],
      ['B', 'MS-SCRN-IP13P-B'],
      ['C', 'MS-SCRN-IP13P-C'],
      ['N', 'MS-SCRN-IP13P-N'],
      ['INC', 'MS-SCRN-IP13P-INC'],
      ['OLED', 'MS-SCRN-IP13P-OLED'],
      ['OEM', 'MS-SCRN-IP13P-OEM'],
    ]
    for (const [grade, code] of cases) {
      expect(generateSkuCode({ partType: 'SCRN', model: 'IP13P', grade })).toBe(code)
    }
  })

  it('gives an incell and a soft OLED screen for the same model distinct codes', () => {
    // Supplier PI KAC26122102: ORGS FHD Incell @ $13.28 vs ORGS Soft OLED-120HZ @ $30.25 —
    // both used to be MS-SCRN-IP13P-N-AFT.
    const incell = generateSkuCode({ partType: 'SCRN', model: 'IP13P', grade: 'INC' })
    const oled = generateSkuCode({ partType: 'SCRN', model: 'IP13P', grade: 'OLED' })
    expect(incell).not.toBe(oled)
  })

  it('keeps pulls and aftermarket apart through the grade alone', () => {
    const codes = ['A', 'B', 'C', 'N', 'INC', 'OLED', 'OEM'].map((grade) =>
      generateSkuCode({ partType: 'BATT', model: 'IP14P', grade }),
    )
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('no longer accepts a source argument', () => {
    expect(() =>
      generateSkuCode({ partType: 'SCRN', model: 'IP14P', grade: 'A', source: 'PULL' } as never),
    ).toThrow(/source is no longer part of a SKU code/)
  })

  it('throws on an unknown partType', () => {
    expect(() => generateSkuCode({ partType: 'WIDGET', model: 'IP14P', grade: 'A' })).toThrow(/Unknown partType/)
  })

  it('throws on an unknown grade, including the old source values', () => {
    for (const grade of ['Z', 'PULL', 'AFT', 'inc', '']) {
      expect(() => generateSkuCode({ partType: 'SCRN', model: 'IP14P', grade })).toThrow(/Unknown grade/)
    }
  })

  it('throws on a malformed model code', () => {
    expect(() => generateSkuCode({ partType: 'SCRN', model: 'ip14p', grade: 'A' })).toThrow(/Invalid model/)
    expect(() => generateSkuCode({ partType: 'SCRN', model: '', grade: 'A' })).toThrow(/Invalid model/)
  })
})
