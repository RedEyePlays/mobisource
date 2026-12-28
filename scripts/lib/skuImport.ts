// Pure planning for scripts/importSkus.ts — no Firestore, no I/O, so every
// rule here is unit-tested (scripts/lib/skuImport.test.ts). The runner
// (skuImportRun.ts) feeds it the CSV text and the set of skuCodes that
// already exist, and gets back exactly what a commit would do.

import { generateSkuCode } from '../../functions/src/lib/generateSkuCode.js'
import { LIST_PRICE_FIELDS, unpricedListPrices } from '../../functions/src/lib/skuPricing.js'
import { gradeLabel, modelLabel, partTypeLabel } from '../../src/lib/labels'

export const PRICE_COLUMNS = LIST_PRICE_FIELDS
export const KNOWN_COLUMNS = ['skuCode', 'trackingMode', ...PRICE_COLUMNS, 'expectedResale'] as const
type KnownColumn = (typeof KNOWN_COLUMNS)[number]

// ---------------------------------------------------------------------------
// CSV — a small RFC 4180 reader (quoted fields, "" escapes, commas and
// newlines inside quotes, CRLF, a UTF-8 BOM). No dependency for 40 lines.
// ---------------------------------------------------------------------------

export interface CsvRow {
  /** 1-based line number the row starts on, for reporting. */
  line: number
  cells: string[]
}

export function parseCsv(text: string): { header: string[]; rows: CsvRow[] } {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text
  const records: CsvRow[] = []
  let cells: string[] = []
  let cell = ''
  let inQuotes = false
  let line = 1
  let recordLine = 1
  let sawContent = false

  const endCell = () => {
    cells.push(cell)
    cell = ''
  }
  const endRecord = () => {
    endCell()
    if (sawContent) records.push({ line: recordLine, cells })
    cells = []
    sawContent = false
  }

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\n') line++
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      sawContent = true
    } else if (ch === ',') {
      endCell()
      sawContent = true
    } else if (ch === '\r') {
      // CRLF: the \n ends the record.
    } else if (ch === '\n') {
      endRecord()
      line++
      recordLine = line
    } else {
      cell += ch
      if (ch.trim()) sawContent = true
    }
  }
  if (inQuotes) throw new Error(`Unterminated quoted field starting on or before line ${recordLine}.`)
  endRecord()

  if (records.length === 0) throw new Error('The CSV is empty.')
  const [headerRow, ...rows] = records
  return { header: headerRow.cells.map((h) => h.trim()), rows }
}

// ---------------------------------------------------------------------------
// Money — dollars as typed in a hand-edited sheet, to integer cents, by
// string splitting. Never multiplies a float by 100.
// ---------------------------------------------------------------------------

/** "22.00" → 2200, "22.5" → 2250, "0" → 0, "" → 0. Throws on anything else ("$22", "1,200", "-1", "2.555"). */
export function dollarsToCents(raw: string | undefined): number {
  const text = (raw ?? '').trim()
  if (text === '') return 0
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text)
  if (!match) {
    throw new Error(`"${text}" is not a dollar amount — use digits with at most two decimals, like 22.00 (no $ or commas).`)
  }
  const [, whole, fraction = ''] = match
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

// ---------------------------------------------------------------------------
// SKU code — decompose, regenerate with the same generator createSku uses,
// and require an exact match: a free checksum against typos.
// ---------------------------------------------------------------------------

export type DecomposeResult =
  | { ok: true; partType: string; model: string; grade: string }
  | { ok: false; reason: string }

export function decomposePartSkuCode(skuCode: string): DecomposeResult {
  const parts = skuCode.split('-')
  if (parts.length === 5) {
    return { ok: false, reason: `${skuCode} has five segments — part codes are MS-{PART}-{MODEL}-{GRADE} now (the SOURCE segment was dropped).` }
  }
  if (parts.length !== 4 || parts.some((p) => p === '')) {
    return { ok: false, reason: `${skuCode} isn't shaped like MS-{PART}-{MODEL}-{GRADE}.` }
  }
  const [, partType, model, grade] = parts
  let regenerated: string
  try {
    regenerated = generateSkuCode({ partType, model, grade })
  } catch (err) {
    return { ok: false, reason: `${skuCode}: ${(err as Error).message}` }
  }
  if (regenerated !== skuCode) {
    return { ok: false, reason: `${skuCode} regenerates as ${regenerated} — check the code for a typo.` }
  }
  return { ok: true, partType, model, grade }
}

// ---------------------------------------------------------------------------
// The plan.
// ---------------------------------------------------------------------------

/** The createSku input for one row (prices in cents). */
export interface ImportSkuInput {
  kind: 'part'
  partType: string
  model: string
  grade: string
  trackingMode: 'bulk' | 'serialized'
  listPriceRetail: number
  listPriceTier1: number
  listPriceTier2: number
  listPriceTier3: number
  expectedResale: number
  active: boolean
}

export type PlannedRow =
  | { action: 'create'; line: number; skuCode: string; label: string; input: ImportSkuInput; warnings: string[] }
  | { action: 'skip'; line: number; skuCode: string; label: string; reason: string; warnings: string[] }
  | { action: 'reject'; line: number; skuCode: string; reason: string; warnings: string[] }

export interface ImportPlan {
  rows: PlannedRow[]
  /** Header problems that don't stop the run, e.g. an unknown column. */
  warnings: string[]
}

/** Maps the header to known columns, tolerating case and surrounding spaces. Throws if skuCode is missing or a column repeats. */
export function mapHeader(header: string[]): { columns: (KnownColumn | null)[]; warnings: string[] } {
  const byLower = new Map(KNOWN_COLUMNS.map((c) => [c.toLowerCase(), c]))
  const warnings: string[] = []
  const seen = new Set<KnownColumn>()
  const columns = header.map((h) => {
    const known = byLower.get(h.toLowerCase()) ?? null
    if (!known) {
      if (h) warnings.push(`Column "${h}" isn't used by the import and is ignored.`)
      return null
    }
    if (seen.has(known)) throw new Error(`Column ${known} appears twice.`)
    seen.add(known)
    return known
  })
  if (!seen.has('skuCode')) throw new Error('The CSV has no skuCode column.')
  return { columns, warnings }
}

/** "iPhone 13 Pro · Screen · Incell" — for a human to read and catch a wrong-but-valid code. */
export function describeParts(partType: string, model: string, grade: string): { label: string; unknownModel: boolean } {
  const modelText = modelLabel(model)
  return {
    label: `${modelText} · ${partTypeLabel(partType)} · ${gradeLabel(grade)}`,
    unknownModel: modelText === model,
  }
}

export function planImport(csvText: string, existingSkuCodes: ReadonlySet<string>): ImportPlan {
  const { header, rows } = parseCsv(csvText)
  const { columns, warnings } = mapHeader(header)
  const seenInFile = new Map<string, number>()

  const planned = rows.map((row): PlannedRow => {
    const value: Partial<Record<KnownColumn, string>> = {}
    columns.forEach((col, i) => {
      if (col) value[col] = (row.cells[i] ?? '').trim()
    })
    const skuCode = value.skuCode ?? ''
    const rowWarnings: string[] = []
    const reject = (reason: string): PlannedRow => ({ action: 'reject', line: row.line, skuCode, reason, warnings: rowWarnings })

    if (row.cells.length > header.length) return reject(`has ${row.cells.length} cells but the header has ${header.length}.`)
    if (!skuCode) return reject('has no skuCode.')

    const firstLine = seenInFile.get(skuCode)
    if (firstLine != null) return reject(`${skuCode} already appears on line ${firstLine}.`)
    seenInFile.set(skuCode, row.line)

    const parts = decomposePartSkuCode(skuCode)
    if (!parts.ok) return reject(parts.reason)

    const { label, unknownModel } = describeParts(parts.partType, parts.model, parts.grade)
    if (unknownModel) rowWarnings.push(`Model ${parts.model} has no label — usually a typo rather than a new model.`)

    const trackingText = value.trackingMode ?? ''
    if (trackingText !== '' && trackingText !== 'bulk' && trackingText !== 'serialized') {
      return reject(`trackingMode "${trackingText}" must be bulk or serialized.`)
    }
    const trackingMode = trackingText === 'serialized' ? 'serialized' : 'bulk'

    const cents: Record<(typeof PRICE_COLUMNS)[number] | 'expectedResale', number> = {
      listPriceRetail: 0, listPriceTier1: 0, listPriceTier2: 0, listPriceTier3: 0, expectedResale: 0,
    }
    for (const col of [...PRICE_COLUMNS, 'expectedResale'] as const) {
      try {
        cents[col] = dollarsToCents(value[col])
      } catch (err) {
        return reject(`${col}: ${(err as Error).message}`)
      }
    }

    // Nothing becomes sellable until it's fully priced: active only if all
    // four list prices are above $0 — the same rule activateSku enforces
    // (unpricedListPrices). Retail with $0 tiers would be a free wholesale sale.
    const unpriced = unpricedListPrices(cents)
    const fullyPriced = unpriced.length === 0
    if (!fullyPriced && unpriced.length < PRICE_COLUMNS.length) {
      rowWarnings.push(`Inactive until fully priced: ${unpriced.join(', ')} ${unpriced.length === 1 ? 'is' : 'are'} $0.`)
    }

    if (existingSkuCodes.has(skuCode)) {
      return { action: 'skip', line: row.line, skuCode, label, reason: 'already exists', warnings: rowWarnings }
    }

    return {
      action: 'create',
      line: row.line,
      skuCode,
      label,
      warnings: rowWarnings,
      input: {
        kind: 'part',
        partType: parts.partType,
        model: parts.model,
        grade: parts.grade,
        trackingMode,
        listPriceRetail: cents.listPriceRetail,
        listPriceTier1: cents.listPriceTier1,
        listPriceTier2: cents.listPriceTier2,
        listPriceTier3: cents.listPriceTier3,
        expectedResale: cents.expectedResale,
        active: fullyPriced,
      },
    }
  })

  return { rows: planned, warnings }
}
