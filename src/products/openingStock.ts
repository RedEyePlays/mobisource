import { cents } from '../types'
import type { Cents } from '../types'

/** One row of the Opening stock form, as typed. */
export interface OpeningStockRow {
  skuCode: string
  qty: string
  /** Dollars, as typed (e.g. "4.20"). */
  unitCost: string
}

export interface OpeningStockLine {
  skuCode: string
  qty: number
  unitCostCAD: Cents
}

export type RowErrors = Partial<Record<'skuCode' | 'qty' | 'unitCost', string>>

/**
 * Turns the typed rows into the addOpeningStock payload (docs/SCHEMA.md §7).
 * Every row needs a SKU, a whole positive qty, and a cost — a blank cost is
 * an error, never a silent $0. `zeroCostSkuCodes` lists rows entered at
 * exactly $0, which the form must have the user confirm before submitting.
 */
export function parseOpeningStockRows(rows: OpeningStockRow[]): {
  lines: OpeningStockLine[]
  errors: RowErrors[]
  zeroCostSkuCodes: string[]
  ok: boolean
} {
  const seen = new Set<string>()
  const errors: RowErrors[] = []
  const lines: OpeningStockLine[] = []

  for (const row of rows) {
    const e: RowErrors = {}
    if (!row.skuCode) e.skuCode = 'Pick a product.'
    else if (seen.has(row.skuCode)) e.skuCode = 'Already on another row.'
    seen.add(row.skuCode)

    const qty = Number(row.qty)
    if (row.qty.trim() === '' || !Number.isInteger(qty) || qty <= 0) e.qty = 'Whole number, 1 or more.'

    const costText = row.unitCost.trim()
    const dollars = Number(costText)
    let unitCostCAD: Cents | null = null
    if (costText === '') e.unitCost = 'Enter what each one cost — every line needs a cost.'
    else if (!Number.isFinite(dollars) || dollars < 0) e.unitCost = 'Enter a cost of $0.00 or more.'
    else if (!/^\d+(\.\d{1,2})?$/.test(costText)) e.unitCost = 'At most two decimal places.'
    else unitCostCAD = cents(Math.round(dollars * 100))

    errors.push(e)
    if (Object.keys(e).length === 0 && unitCostCAD != null) {
      lines.push({ skuCode: row.skuCode, qty, unitCostCAD })
    }
  }

  const ok = rows.length > 0 && errors.every((e) => Object.keys(e).length === 0)
  return {
    lines: ok ? lines : [],
    errors,
    zeroCostSkuCodes: ok ? lines.filter((l) => l.unitCostCAD === 0).map((l) => l.skuCode) : [],
    ok,
  }
}
