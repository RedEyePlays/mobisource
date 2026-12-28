import { describe, expect, it } from 'vitest'
import { decomposePartSkuCode, dollarsToCents, mapHeader, parseCsv, planImport } from './skuImport'
import type { PlannedRow } from './skuImport'
import { formatCents } from './formatCents'

const none = new Set<string>()
const only = <A extends PlannedRow['action']>(rows: PlannedRow[], action: A) =>
  rows.filter((r): r is Extract<PlannedRow, { action: A }> => r.action === action)

describe('dollarsToCents', () => {
  it('parses dollars as strings, never via float × 100', () => {
    expect(dollarsToCents('22.00')).toBe(2200)
    expect(dollarsToCents('22.5')).toBe(2250)
    expect(dollarsToCents('0')).toBe(0)
    expect(dollarsToCents('13.28')).toBe(1328)
    expect(dollarsToCents('30.25')).toBe(3025)
    expect(dollarsToCents('0.29')).toBe(29) // 0.29 * 100 = 28.999… as a float
    expect(dollarsToCents('1005.15')).toBe(100515) // 1005.15 * 100 = 100514.999…
    expect(dollarsToCents(' 7 ')).toBe(700)
  })

  it('treats blank or missing as 0', () => {
    expect(dollarsToCents('')).toBe(0)
    expect(dollarsToCents('   ')).toBe(0)
    expect(dollarsToCents(undefined)).toBe(0)
  })

  it('refuses anything that is not plain dollars', () => {
    for (const bad of ['$22.00', '1,200.00', '-1', '22.555', '22.', '.5', 'abc', '1e3', '12345678']) {
      expect(() => dollarsToCents(bad), bad).toThrow(/not a dollar amount/)
    }
  })
})

describe('decomposePartSkuCode', () => {
  it('decomposes a four-segment code that regenerates exactly', () => {
    expect(decomposePartSkuCode('MS-SCRN-IP13P-INC')).toEqual({ ok: true, partType: 'SCRN', model: 'IP13P', grade: 'INC' })
  })

  it('rejects malformed codes', () => {
    for (const bad of ['MS-SCRN-IP13P', 'MS-SCRN--INC', 'SCRN-IP13P-INC', 'MS-SCRN-IP13P-INC-X-Y', '']) {
      expect(decomposePartSkuCode(bad).ok, bad).toBe(false)
    }
  })

  it('explains an old five-segment code', () => {
    const r = decomposePartSkuCode('MS-SCRN-IP13P-N-AFT')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/five segments/)
  })

  it('rejects a code that decomposes but regenerates differently — the checksum', () => {
    const r = decomposePartSkuCode('XS-SCRN-IP13P-INC')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe('XS-SCRN-IP13P-INC regenerates as MS-SCRN-IP13P-INC — check the code for a typo.')
  })

  it('rejects unknown part types, grades and lowercase models via the real generator', () => {
    expect(decomposePartSkuCode('MS-SCREEN-IP13P-INC').ok).toBe(false)
    expect(decomposePartSkuCode('MS-SCRN-IP13P-INCELL').ok).toBe(false)
    expect(decomposePartSkuCode('MS-SCRN-ip13p-INC').ok).toBe(false)
  })
})

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas and newlines inside quotes, CRLF and a BOM', () => {
    const { header, rows } = parseCsv('\uFEFFskuCode,note\r\nMS-A,"a, ""b"""\r\nMS-B,"two\nlines"\r\n\r\nMS-C,x\r\n')
    expect(header).toEqual(['skuCode', 'note'])
    expect(rows.map((r) => r.cells)).toEqual([
      ['MS-A', 'a, "b"'],
      ['MS-B', 'two\nlines'],
      ['MS-C', 'x'],
    ])
    expect(rows.map((r) => r.line)).toEqual([2, 3, 6])
  })

  it('fails loudly on an unterminated quote or an empty file', () => {
    expect(() => parseCsv('skuCode\n"MS-A')).toThrow(/Unterminated/)
    expect(() => parseCsv('')).toThrow(/empty/)
  })
})

describe('mapHeader', () => {
  it('maps known columns case-insensitively and warns about the rest', () => {
    const r = mapHeader(['SKUCODE', ' listpriceretail ', 'Description'].map((h) => h.trim()))
    expect(r.columns).toEqual(['skuCode', 'listPriceRetail', null])
    expect(r.warnings).toEqual(['Column "Description" isn\'t used by the import and is ignored.'])
  })

  it('requires skuCode and refuses a repeated column', () => {
    expect(() => mapHeader(['listPriceRetail'])).toThrow(/no skuCode column/)
    expect(() => mapHeader(['skuCode', 'skucode'])).toThrow(/appears twice/)
  })
})

describe('planImport', () => {
  it('builds a createSku input in cents, defaulting trackingMode to bulk', () => {
    const plan = planImport(
      'skuCode,listPriceRetail,listPriceTier1,listPriceTier2,listPriceTier3,expectedResale\nMS-SCRN-IP13P-INC,45.00,40,38.5,35,18.00\n',
      none,
    )
    const [row] = only(plan.rows, 'create')
    expect(row.label).toBe('iPhone 13 Pro · Screen · Incell')
    expect(row.input).toEqual({
      kind: 'part', partType: 'SCRN', model: 'IP13P', grade: 'INC', trackingMode: 'bulk',
      listPriceRetail: 4500, listPriceTier1: 4000, listPriceTier2: 3850, listPriceTier3: 3500, expectedResale: 1800,
      active: true,
    })
    expect(row.warnings).toEqual([])
  })

  it('creates an unpriced row inactive — every list price absent or zero', () => {
    const plan = planImport('skuCode,listPriceRetail,expectedResale\nMS-SCRN-IP13P-INC,,18.00\nMS-SCRN-IP13P-OLED,0,42\n', none)
    expect(only(plan.rows, 'create').map((r) => [r.skuCode, r.input.active])).toEqual([
      ['MS-SCRN-IP13P-INC', false],
      ['MS-SCRN-IP13P-OLED', false],
    ])
    // No price columns at all is unpriced too.
    expect(only(planImport('skuCode\nMS-BATT-IP14P-N\n', none).rows, 'create')[0].input.active).toBe(false)
  })

  it('creates active only when all four list prices are set and above $0', () => {
    const [row] = only(planImport('skuCode,listPriceRetail,listPriceTier1,listPriceTier2,listPriceTier3\nMS-SCRN-IP13P-INC,45,40,38,35\n', none).rows, 'create')
    expect(row.input.active).toBe(true)
    expect(row.warnings).toEqual([])
  })

  it('lands retail-only pricing inactive — $0 tiers would be free wholesale sales — naming what is missing', () => {
    const [row] = only(planImport('skuCode,listPriceRetail\nMS-BATT-IP14P-N,22.50\n', none).rows, 'create')
    expect(row.input.active).toBe(false)
    expect(row.input.listPriceRetail).toBe(2250) // the price that was set is kept
    expect(row.warnings).toEqual(['Inactive until fully priced: listPriceTier1, listPriceTier2, listPriceTier3 are $0.'])
  })

  it('lands three of four prices inactive too', () => {
    const [row] = only(planImport('skuCode,listPriceRetail,listPriceTier1,listPriceTier2,listPriceTier3\nMS-SCRN-IP13P-INC,45,40,38,0\n', none).rows, 'create')
    expect(row.input.active).toBe(false)
    expect(row.warnings).toEqual(['Inactive until fully priced: listPriceTier3 is $0.'])
  })

  it('honours an explicit serialized trackingMode and rejects anything else', () => {
    const plan = planImport('skuCode,trackingMode\nMS-SCRN-IP13P-A,serialized\nMS-SCRN-IP13P-B,\nMS-SCRN-IP13P-C,Bulk\n', none)
    expect(plan.rows.map((r) => (r.action === 'create' ? r.input.trackingMode : r.action))).toEqual(['serialized', 'bulk', 'reject'])
  })

  it('skips codes that already exist', () => {
    const plan = planImport('skuCode\nMS-SCRN-IP13P-INC\nMS-SCRN-IP13P-OLED\n', new Set(['MS-SCRN-IP13P-INC']))
    expect(plan.rows.map((r) => r.action)).toEqual(['skip', 'create'])
  })

  it('rejects typos, bad prices, duplicates and blank codes with the line number, creating nothing for them', () => {
    const csv = [
      'skuCode,listPriceRetail',
      'MS-SCRN-IP13P-INC,45',
      'XS-SCRN-IP13P-OLED,45', // line 3: checksum
      'MS-SCRN-IP13P-INC,45', // line 4: duplicate of line 2
      'MS-BATT-IP14P-N,$22', // line 5: bad price
      ',45', // line 6: no code
      'MS-SCRN-IP13P-N-AFT,45', // line 7: old format
    ].join('\n')
    const plan = planImport(csv, none)
    expect(only(plan.rows, 'create').map((r) => r.line)).toEqual([2])
    expect(only(plan.rows, 'reject').map((r) => [r.line, r.reason])).toEqual([
      [3, 'XS-SCRN-IP13P-OLED regenerates as MS-SCRN-IP13P-OLED — check the code for a typo.'],
      [4, 'MS-SCRN-IP13P-INC already appears on line 2.'],
      [5, 'listPriceRetail: "$22" is not a dollar amount — use digits with at most two decimals, like 22.00 (no $ or commas).'],
      [6, 'has no skuCode.'],
      [7, expect.stringMatching(/five segments/)],
    ])
  })

  it('warns when a well-formed code names a model with no label', () => {
    const [row] = only(planImport('skuCode\nMS-SCRN-IP13PP-INC\n', none).rows, 'create')
    expect(row.label).toBe('IP13PP · Screen · Incell')
    expect(row.warnings).toEqual(['Model IP13PP has no label — usually a typo rather than a new model.'])
  })

  it('rejects a row with more cells than the header', () => {
    const plan = planImport('skuCode,listPriceRetail\nMS-SCRN-IP13P-INC,45,oops\n', none)
    expect(only(plan.rows, 'reject')[0].reason).toMatch(/3 cells but the header has 2/)
  })
})

describe('formatCents', () => {
  it('prints cents as dollars without floats', () => {
    expect([0, 5, 2200, 100515, -250].map(formatCents)).toEqual(['$0.00', '$0.05', '$22.00', '$1005.15', '-$2.50'])
  })
})
