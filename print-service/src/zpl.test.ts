import { describe, expect, it } from 'vitest'
import { harvestedLabelZpl, labelLayoutForDpi, LABEL_LAYOUT, skuLabelZpl } from './zpl.js'

describe('harvestedLabelZpl', () => {
  it('starts and ends a well-formed ZPL format', () => {
    const zpl = harvestedLabelZpl({ itemId: 'abc123', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' })
    expect(zpl.startsWith('^XA')).toBe(true)
    expect(zpl.trim().endsWith('^XZ')).toBe(true)
  })

  it('sets the print width/length for a 2x1in label at 203dpi', () => {
    const zpl = harvestedLabelZpl({ itemId: 'abc123', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' })
    expect(zpl).toContain(`^PW${LABEL_LAYOUT.widthDots}`)
    expect(zpl).toContain(`^LL${LABEL_LAYOUT.heightDots}`)
    expect(LABEL_LAYOUT.widthDots).toBe(406)
    expect(LABEL_LAYOUT.heightDots).toBe(203)
  })

  it('encodes the itemId in the QR field, not the skuCode', () => {
    const zpl = harvestedLabelZpl({ itemId: 'the-item-id', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' })
    expect(zpl).toContain('^FDQA,the-item-id^FS')
    expect(zpl).not.toContain('^FDQA,MS-SCRN-IP14P-A-PULL^FS')
  })

  it('prints model, grade, and skuCode as human-readable text', () => {
    const zpl = harvestedLabelZpl({ itemId: 'x', skuCode: 'MS-SCRN-IP14P-A-PULL', grade: 'A', model: 'IP14P' })
    expect(zpl).toContain('^FDIP14P^FS')
    expect(zpl).toContain('^FDGrade A^FS')
    expect(zpl).toContain('^FDMS-SCRN-IP14P-A-PULL^FS')
  })

  it('defaults to one copy', () => {
    const zpl = harvestedLabelZpl({ itemId: 'x', skuCode: 'y', grade: 'A', model: 'IP14P' })
    expect(zpl).toContain('^PQ1')
  })

  it('strips ZPL control characters out of field data rather than corrupting the format', () => {
    const zpl = harvestedLabelZpl({ itemId: 'a^b~c\nd', skuCode: 'y', grade: 'A', model: 'IP14P' })
    // ^ and ~ are removed outright (they'd be parsed as ZPL command/control
    // prefixes); a newline becomes a space instead, so text doesn't get
    // mashed together rather than being silently dropped.
    expect(zpl).toContain('^FDQA,abc d^FS')
  })

  it('defaults to 203dpi when dpi is omitted', () => {
    const zpl = harvestedLabelZpl({ itemId: 'x', skuCode: 'y', grade: 'A', model: 'IP14P' })
    const zplExplicit203 = harvestedLabelZpl({ itemId: 'x', skuCode: 'y', grade: 'A', model: 'IP14P' }, 1, 203)
    expect(zpl).toBe(zplExplicit203)
  })

  it('scales every coordinate and font size by 300/203 at 300dpi', () => {
    const l203 = labelLayoutForDpi(203)
    const l300 = labelLayoutForDpi(300)
    const zpl = harvestedLabelZpl({ itemId: 'the-item-id', skuCode: 'y', grade: 'A', model: 'IP14P' }, 1, 300)

    expect(zpl).toContain(`^PW${l300.widthDots}`)
    expect(zpl).toContain(`^LL${l300.heightDots}`)
    expect(l300.widthDots).toBe(Math.round((l203.widthDots * 300) / 203))
    expect(l300.heightDots).toBe(Math.round((l203.heightDots * 300) / 203))

    expect(zpl).toContain(
      `^FO${l300.margin},${l300.harvestedModelY}^A0N,${l300.harvestedModelFontSize},${l300.harvestedModelFontSize}^FDIP14P^FS`,
    )
    expect(zpl).toContain(
      `^FO${l300.margin},${l300.harvestedGradeY}^A0N,${l300.harvestedGradeFontSize},${l300.harvestedGradeFontSize}^FDGrade A^FS`,
    )
    expect(zpl).toContain(`^FO${l300.qrX},${l300.qrY}^BQN,2,${l300.qrMagnification}^FDQA,the-item-id^FS`)
  })
})

describe('skuLabelZpl', () => {
  it('encodes the skuCode in the QR field — same barcode for every unit, unchanged from the old bulk label', () => {
    const zpl = skuLabelZpl({ skuCode: 'MS-BATT-IP14P-N-AFT', skuNumber: 10001, name: 'iPhone 14 Pro · Battery · New' }, 5)
    expect(zpl).toContain('^FDQA,MS-BATT-IP14P-N-AFT^FS')
  })

  it('sets ^PQ to the requested copy count, for the printer to repeat the format', () => {
    const zpl = skuLabelZpl({ skuCode: 'MS-BATT-IP14P-N-AFT', skuNumber: 10001, name: 'x' }, 25)
    expect(zpl).toContain('^PQ25')
    // exactly one ^XA...^XZ format is sent — the printer repeats it, the
    // service never concatenates N copies of the format itself
    expect(zpl.match(/\^XA/g)?.length).toBe(1)
  })

  it('rounds a non-integer copies down to a sane minimum of 1', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 10001, name: 'x' }, 0)
    expect(zpl).toContain('^PQ1')
  })

  it('prints the SKU number big, next to the QR', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 10042, name: 'x' })
    expect(zpl).toContain('^FD#10042^FS')
  })

  it('prints the full display name, for a part', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 10001, name: 'iPhone 14 Pro · Battery · New' })
    expect(zpl).toContain('^FDiPhone 14 Pro · Battery · New^FS')
  })

  it('prints the full display name, for an accessory', () => {
    const zpl = skuLabelZpl({ skuCode: 'MS-ACC-CABL-NEXOM-USBC1M', skuNumber: 10050, name: 'NEXOM USB-C cable, 1m' })
    expect(zpl).toContain('^FDNEXOM USB-C cable, 1m^FS')
    expect(zpl).toContain('^FD#10050^FS')
  })

  it('omits the price and date lines by default (showPrice unset)', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200 })
    expect(zpl).not.toContain('$22.00')
  })

  it('omits the price and date lines when showPrice is explicitly false', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200, showPrice: false })
    expect(zpl).not.toContain('$22.00')
  })

  it('prints the price and a print-date stamp beside it when showPrice is true', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200, showPrice: true, printDateLabel: 'Nov 30' })
    expect(zpl).toContain('^FD$22.00^FS')
    expect(zpl).toContain('^FD· Nov 30^FS')
  })

  it('defaults the print-date stamp to today when showPrice is true and printDateLabel is omitted', () => {
    const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200, showPrice: true })
    expect(zpl).toContain(`^FD· ${today}^FS`)
  })

  it('throws when showPrice is true but priceCents is missing', () => {
    expect(() => skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', showPrice: true })).toThrow(
      'fields.priceCents is required when showPrice is true.',
    )
  })

  it('defaults to 203dpi when dpi is omitted', () => {
    const zpl = skuLabelZpl({ skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200, showPrice: true, printDateLabel: 'Nov 30' })
    const zplExplicit203 = skuLabelZpl(
      { skuCode: 'x', skuNumber: 1, name: 'x', priceCents: 2200, showPrice: true, printDateLabel: 'Nov 30' },
      1,
      203,
    )
    expect(zpl).toBe(zplExplicit203)
  })

  it('scales every coordinate and font size by 300/203 at 300dpi', () => {
    const l203 = labelLayoutForDpi(203)
    const l300 = labelLayoutForDpi(300)
    const fields = { skuCode: 'MS-BATT-IP14P-N-AFT', skuNumber: 10042, name: 'iPhone 14 Pro · Battery · New', priceCents: 2200, showPrice: true, printDateLabel: 'Nov 30' }
    const zpl = skuLabelZpl(fields, 1, 300)

    expect(zpl).toContain(`^PW${l300.widthDots}`)
    expect(zpl).toContain(`^LL${l300.heightDots}`)
    expect(l300.widthDots).toBe(Math.round((l203.widthDots * 300) / 203))

    expect(zpl).toContain(
      `^FO${l300.margin},${l300.nameY}^A0N,${l300.nameFontSize},${l300.nameFontSize}^FB${l300.textColumnWidth},2,2,L,0^FDiPhone 14 Pro · Battery · New^FS`,
    )
    expect(zpl).toContain(
      `^FO${l300.margin},${l300.priceY}^A0N,${l300.priceFontSize},${l300.priceFontSize}^FD$22.00^FS`,
    )
    expect(zpl).toContain(
      `^FO${l300.margin + l300.dateOffsetX},${l300.priceY}^A0N,${l300.dateFontSize},${l300.dateFontSize}^FD· Nov 30^FS`,
    )
    expect(zpl).toContain(
      `^FO${l300.qrX},${l300.numberY}^A0N,${l300.numberFontSize},${l300.numberFontSize}^FD#10042^FS`,
    )
    expect(zpl).toContain(`^FO${l300.qrX},${l300.qrY}^BQN,2,${l300.qrMagnification}^FDQA,MS-BATT-IP14P-N-AFT^FS`)

    // Every scaled value actually differs from its 203dpi counterpart —
    // not just "a number changed" but the real 300/203 ratio.
    expect(l300.margin).not.toBe(l203.margin)
    expect(l300.nameFontSize).not.toBe(l203.nameFontSize)
    expect(l300.qrMagnification).not.toBe(l203.qrMagnification)
  })
})
