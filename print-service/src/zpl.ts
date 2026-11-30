// ZPL label generation for a Zebra ZD421, 2" x 1" direct thermal labels.
// The ZD421 ships in two resolutions — 203 dpi (8 dots/mm, the default)
// and 300 dpi — and every coordinate/size below has to scale by
// `dpi/203` to print at the same physical size on either one. `dpi`
// defaults to 203 everywhere for backward compatibility with any caller
// that doesn't yet send it.
//
// Two label types (docs/SCHEMA.md's tracking modes, §2):
// - harvested: one per serialized stockItem. QR encodes the itemId (the
//   Firestore doc ID), since that's the only thing that uniquely identifies
//   a physical harvested part. Human-readable model/SKU/grade alongside it.
// - sku: one SKU-level shelf/bin label, for *any* SKU (part or accessory,
//   bulk or serialized tracking mode) — printed identically N times via
//   `copies`. QR encodes the skuCode, same as every prior "bulk" label —
//   this is a drop-in replacement for the old `bulkLabelZpl`/`bulk`
//   template, just no longer limited to bulk-tracked SKUs. There's no
//   per-unit identity to encode for a SKU-level label (docs/SCHEMA.md §2:
//   bulk items carry qty + weighted-average cost, not per-unit records;
//   a serialized SKU's shelf label is a bin label, not a per-unit one —
//   see src/pos/lookup.ts on the frontend for how a scanned skuCode still
//   routes to a unit picker rather than a specific item).

export type Dpi = 203 | 300

/** All layout numbers below are dots at 203dpi; `scale` converts to any
 * supported dpi by the same ratio a real 300dpi ZD421 would need. */
function scale(dotsAt203: number, dpi: Dpi): number {
  return Math.round((dotsAt203 * dpi) / 203)
}

// Base layout, in dots at 203dpi — the printer's default resolution.
const BASE = {
  dotsPerInch: 203,
  widthDots: 2 * 203, // 406
  heightDots: 1 * 203, // 203
  margin: 16,
  textColumnWidth: 204, // leaves room for the QR column starting at qrX
  qrX: 236,
  qrY: 48, // leaves room above the QR for the big SKU number
  qrMagnification: 4, // module cell size factor for ^BQ, model 2
  numberY: 4, // big SKU number, directly above the QR
  numberFontSize: 28,
  // sku label (unified part/accessory, bulk/serialized shelf label)
  nameY: 10,
  nameFontSize: 26,
  codeY: 88,
  codeFontHeight: 16,
  codeFontWidth: 13,
  priceY: 126,
  priceFontSize: 20,
  dateOffsetX: 110, // x-offset (dots, from margin) where the date field starts — see skuLabelZpl
  dateFontSize: 14,
  // harvested label (unchanged visually from before dpi support existed)
  harvestedModelY: 14,
  harvestedModelFontSize: 32,
  harvestedGradeY: 52,
  harvestedGradeFontSize: 22,
  harvestedCodeY: 84,
  harvestedCodeFontHeight: 16,
  harvestedCodeFontWidth: 13,
} as const

export interface LabelLayout {
  dotsPerInch: number
  widthDots: number
  heightDots: number
  margin: number
  textColumnWidth: number
  qrX: number
  qrY: number
  qrMagnification: number
  numberY: number
  numberFontSize: number
  nameY: number
  nameFontSize: number
  codeY: number
  codeFontHeight: number
  codeFontWidth: number
  priceY: number
  priceFontSize: number
  dateOffsetX: number
  dateFontSize: number
  harvestedModelY: number
  harvestedModelFontSize: number
  harvestedGradeY: number
  harvestedGradeFontSize: number
  harvestedCodeY: number
  harvestedCodeFontHeight: number
  harvestedCodeFontWidth: number
}

/** The full layout, scaled to the given dpi (203 by default). */
export function labelLayoutForDpi(dpi: Dpi = 203): LabelLayout {
  const s = (v: number) => scale(v, dpi)
  return {
    dotsPerInch: dpi,
    widthDots: s(BASE.widthDots),
    heightDots: s(BASE.heightDots),
    margin: s(BASE.margin),
    textColumnWidth: s(BASE.textColumnWidth),
    qrX: s(BASE.qrX),
    qrY: s(BASE.qrY),
    qrMagnification: Math.max(1, s(BASE.qrMagnification)),
    numberY: s(BASE.numberY),
    numberFontSize: s(BASE.numberFontSize),
    nameY: s(BASE.nameY),
    nameFontSize: s(BASE.nameFontSize),
    codeY: s(BASE.codeY),
    codeFontHeight: s(BASE.codeFontHeight),
    codeFontWidth: s(BASE.codeFontWidth),
    priceY: s(BASE.priceY),
    priceFontSize: s(BASE.priceFontSize),
    dateOffsetX: s(BASE.dateOffsetX),
    dateFontSize: s(BASE.dateFontSize),
    harvestedModelY: s(BASE.harvestedModelY),
    harvestedModelFontSize: s(BASE.harvestedModelFontSize),
    harvestedGradeY: s(BASE.harvestedGradeY),
    harvestedGradeFontSize: s(BASE.harvestedGradeFontSize),
    harvestedCodeY: s(BASE.harvestedCodeY),
    harvestedCodeFontHeight: s(BASE.harvestedCodeFontHeight),
    harvestedCodeFontWidth: s(BASE.harvestedCodeFontWidth),
  }
}

/** The 203dpi (default) layout — kept as a plain constant for callers
 * (tests, render-previews) that only ever care about the default. */
export const LABEL_LAYOUT: LabelLayout = labelLayoutForDpi(203)

export interface HarvestedLabelFields {
  itemId: string
  skuCode: string
  grade: string
  model: string
}

/**
 * The one SKU-level label layout — for every SKU, part or accessory, bulk
 * or serialized tracking mode (docs/SCHEMA.md §2). skuNumber is always
 * present and always printed, big, next to the QR. `name` is the fully
 * formatted display name (e.g. "iPhone 14 Pro · Screen · Grade A" for a
 * part, "NEXOM USB-C cable, 1m" for an accessory) — built by the caller
 * via `skuLabel()` (src/lib/labels.ts on the frontend) rather than
 * reconstructed here, so the formatting rules live in exactly one place.
 *
 * The retail price is optional per print job (`showPrice`) — callers
 * decide the default (on for an accessory, off for a part — see
 * src/skus/SkuList.tsx/SkuForm.tsx). When shown, `priceCents` is
 * required, and the print date is shown next to it so a stale price
 * sticker is visually obvious; `printDateLabel` lets the caller supply an
 * already-formatted date (e.g. via src/lib/labels.ts's `formatDate`) and
 * defaults to this machine's current date (short form) if omitted.
 */
export interface SkuLabelFields {
  skuCode: string
  skuNumber: number
  name: string
  /** Cents. Required when showPrice is true. */
  priceCents?: number
  /** Defaults to false (no price line) when omitted. */
  showPrice?: boolean
  /** Pre-formatted date text shown beside the price, e.g. "Nov 30". Only used when showPrice is true. */
  printDateLabel?: string
}

/**
 * ZPL treats `^` as its command prefix and `~` as its control-character
 * prefix — either one appearing inside an `^FD...^FS` data field would
 * corrupt the format. Our own data (SKU codes, Firestore auto-IDs, part
 * types) never legitimately contains them, so stripping rather than
 * escaping is safe and keeps the printer's own font tables intact.
 */
function zplSafe(value: string): string {
  return value.replace(/[\^~]/g, '').replace(/[\r\n]/g, ' ').trim()
}

function labelHeader(layout: LabelLayout): string[] {
  return ['^XA', '^CI28', `^PW${layout.widthDots}`, `^LL${layout.heightDots}`, '^LH0,0']
}

/** ^PQ (print quantity) must come right before ^XZ — this is how one ZPL format asks the printer itself to repeat a label, rather than the caller resending the same bytes N times. */
function labelFooter(copies: number): string[] {
  const qty = Math.max(1, Math.round(copies))
  return [`^PQ${qty}`, '^XZ']
}

function qrField(data: string, layout: LabelLayout): string {
  return `^FO${layout.qrX},${layout.qrY}^BQN,2,${layout.qrMagnification}^FDQA,${zplSafe(data)}^FS`
}

function defaultPrintDateLabel(): string {
  return new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/**
 * Harvested part label: QR encodes itemId, plus model/SKU/grade as
 * human-readable text. One per created stockItem — see src/printing on the
 * frontend for the actual print trigger. Layout unchanged from before dpi
 * support — only the dpi scaling is new.
 */
export function harvestedLabelZpl(fields: HarvestedLabelFields, copies = 1, dpi: Dpi = 203): string {
  const layout = labelLayoutForDpi(dpi)
  const { itemId, skuCode, grade, model } = fields
  return [
    ...labelHeader(layout),
    `^FO${layout.margin},${layout.harvestedModelY}^A0N,${layout.harvestedModelFontSize},${layout.harvestedModelFontSize}^FD${zplSafe(model)}^FS`,
    `^FO${layout.margin},${layout.harvestedGradeY}^A0N,${layout.harvestedGradeFontSize},${layout.harvestedGradeFontSize}^FDGrade ${zplSafe(grade)}^FS`,
    `^FO${layout.margin},${layout.harvestedCodeY}^A0N,${layout.harvestedCodeFontHeight},${layout.harvestedCodeFontWidth}^FB${layout.textColumnWidth},3,2,L,0^FD${zplSafe(skuCode)}^FS`,
    qrField(itemId, layout),
    ...labelFooter(copies),
  ].join('\n')
}

/**
 * The unified SKU label — replaces the old `bulkLabelZpl`. Same QR
 * contents/position as before (skuCode, unchanged — every label already
 * stuck on a shelf keeps scanning correctly), same big SKU number next to
 * it, plus the SKU's full display name and an optional price + print-date
 * line.
 */
export function skuLabelZpl(fields: SkuLabelFields, copies = 1, dpi: Dpi = 203): string {
  const layout = labelLayoutForDpi(dpi)
  const { skuCode, skuNumber, name, priceCents, showPrice, printDateLabel } = fields

  const lines = [
    ...labelHeader(layout),
    `^FO${layout.margin},${layout.nameY}^A0N,${layout.nameFontSize},${layout.nameFontSize}^FB${layout.textColumnWidth},2,2,L,0^FD${zplSafe(name)}^FS`,
    `^FO${layout.margin},${layout.codeY}^A0N,${layout.codeFontHeight},${layout.codeFontWidth}^FB${layout.textColumnWidth},2,2,L,0^FD${zplSafe(skuCode)}^FS`,
  ]

  if (showPrice) {
    if (priceCents == null) throw new Error('fields.priceCents is required when showPrice is true.')
    const priceText = `$${(priceCents / 100).toFixed(2)}`
    const dateText = printDateLabel ?? defaultPrintDateLabel()
    lines.push(
      `^FO${layout.margin},${layout.priceY}^A0N,${layout.priceFontSize},${layout.priceFontSize}^FD${zplSafe(priceText)}^FS`,
    )
    // The date field starts `dateOffsetX` dots after the margin — a fixed
    // x position, not one measured off the price text's rendered width
    // (ZPL has no built-in text measurement). Fine in practice: prices
    // here are a handful of characters ("$199.99") and the layout leaves
    // slack before qrX.
    lines.push(
      `^FO${layout.margin + layout.dateOffsetX},${layout.priceY}^A0N,${layout.dateFontSize},${layout.dateFontSize}^FD· ${zplSafe(dateText)}^FS`,
    )
  }

  lines.push(
    `^FO${layout.qrX},${layout.numberY}^A0N,${layout.numberFontSize},${layout.numberFontSize}^FD#${skuNumber}^FS`,
  )
  lines.push(qrField(skuCode, layout))
  lines.push(...labelFooter(copies))

  return lines.join('\n')
}
