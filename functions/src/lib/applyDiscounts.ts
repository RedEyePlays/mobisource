import { proportionalSplit } from './proportionalSplit.js'
import { cents } from './types.js'
import type { Cents } from './types.js'

// ---------------------------------------------------------------------------
// Discounts — docs/SCHEMA.md §21. Pure: takes already-resolved catalog
// prices (resolveLinePrice's output) and discount *instructions*, never a
// client-supplied final price — the caller (createOrder.ts) is what makes
// that guarantee stick, by only ever passing this function prices it just
// resolved itself. Two kinds, applied in order:
//
// 1. Line overrides: set a line's own unitPrice directly.
// 2. A sale discount (amount or percent off the whole, post-override
//    subtotal), spread across lines in proportion to their own (already
//    overridden) totals via proportionalSplit — the same floor-division-
//    plus-remainder-to-largest-weight shape used everywhere else in this
//    codebase a total has to divide exactly across several entries.
//
// Every resulting unitPrice is a real, final per-unit price — nothing
// downstream (soldPrice, the ledger, margins, Donor ROI) ever has to know
// a discount happened or subtract one out.
// ---------------------------------------------------------------------------

export interface DiscountLine {
  listUnitPrice: Cents
  unitCost: Cents
  qty: number
}

export interface LineOverrideInstruction {
  /** Index into the `lines` array passed to applyDiscounts, in the same order. */
  index: number
  /** The new unit price, in cents. */
  unitPrice: number
}

export interface SaleDiscountInstruction {
  type: 'amount' | 'percent'
  /** Cents for 'amount'; 0-100 for 'percent'. */
  value: number
}

export interface AppliedLineOverride {
  index: number
  listUnitPrice: Cents
  overriddenUnitPrice: Cents
  /** Whether overriddenUnitPrice is below that line's unitCost — recorded for audit, never blocks the sale (the UI already warned before charging). */
  belowCost: boolean
}

export interface AppliedSaleDiscount {
  type: 'amount' | 'percent'
  value: number
  /** The actual cents knocked off the post-override subtotal. */
  amountCents: Cents
}

export interface AppliedLine {
  /** Index into the `lines` array passed to applyDiscounts this came from — repeats when a line split (below). */
  sourceIndex: number
  unitPrice: Cents
  qty: number
}

export interface ApplyDiscountsResult {
  /**
   * The final lines — not necessarily one per input line. A sale discount's
   * per-line share doesn't always divide evenly across a bulk line's units
   * (docs/SCHEMA.md §21): rather than reject the whole sale over cent-level
   * luck, that line splits into two — most units at the floor price, the
   * remainder at one cent more — so Σ unitPrice×qty always lands on the
   * line's exact discounted share. A serialized line is always qty 1, so
   * `newTotal % 1` is always 0 and it never splits.
   */
  lines: AppliedLine[]
  lineOverrides: AppliedLineOverride[]
  saleDiscount: AppliedSaleDiscount | null
}

export function applyDiscounts(
  lines: DiscountLine[],
  overrides: LineOverrideInstruction[],
  saleDiscount: SaleDiscountInstruction | null,
): ApplyDiscountsResult {
  if (lines.length === 0) {
    throw new Error('At least one line is required.')
  }

  const seenIndexes = new Set<number>()
  for (const o of overrides) {
    if (!Number.isInteger(o.index) || o.index < 0 || o.index >= lines.length) {
      throw new Error(`lineOverrides: index ${o.index} is out of range.`)
    }
    if (seenIndexes.has(o.index)) {
      throw new Error(`lineOverrides: duplicate override for line ${o.index}.`)
    }
    seenIndexes.add(o.index)
    if (!Number.isInteger(o.unitPrice) || o.unitPrice < 0) {
      throw new Error(`lineOverrides: unitPrice for line ${o.index} must be a non-negative integer (cents).`)
    }
  }

  const overrideByIndex = new Map(overrides.map((o) => [o.index, o]))
  const unitPrices: Cents[] = lines.map((line, i) => {
    const override = overrideByIndex.get(i)
    return cents(override ? override.unitPrice : line.listUnitPrice)
  })
  let resultLines: AppliedLine[] = lines.map((line, i) => ({
    sourceIndex: i,
    unitPrice: unitPrices[i],
    qty: line.qty,
  }))

  const lineOverrides: AppliedLineOverride[] = overrides.map((o) => {
    const line = lines[o.index]
    return {
      index: o.index,
      listUnitPrice: line.listUnitPrice,
      overriddenUnitPrice: cents(o.unitPrice),
      belowCost: o.unitPrice < line.unitCost,
    }
  })

  let appliedSaleDiscount: AppliedSaleDiscount | null = null

  if (saleDiscount) {
    const lineTotals = lines.map((line, i) => unitPrices[i] * line.qty)
    const subtotal = lineTotals.reduce((sum, t) => sum + t, 0)

    let amountCents: number
    if (saleDiscount.type === 'amount') {
      if (!Number.isInteger(saleDiscount.value) || saleDiscount.value < 0) {
        throw new Error('A dollar-amount discount must be a non-negative integer (cents).')
      }
      amountCents = saleDiscount.value
    } else {
      if (!(typeof saleDiscount.value === 'number' && saleDiscount.value >= 0 && saleDiscount.value <= 100)) {
        throw new Error('A percentage discount must be between 0 and 100.')
      }
      amountCents = Math.round(subtotal * (saleDiscount.value / 100))
    }
    if (amountCents > subtotal) {
      throw new Error(`Discount of ${amountCents} cents exceeds the subtotal of ${subtotal} cents.`)
    }

    const perLineDiscount = proportionalSplit(amountCents, lineTotals)

    resultLines = lines.flatMap((line, i) => {
      const newTotal = lineTotals[i] - perLineDiscount[i]
      if (newTotal < 0) {
        // Should be unreachable given amountCents <= subtotal above — a
        // loud failure here beats a silently negative line.
        throw new Error(`Discount share for line ${i} exceeds its own total.`)
      }
      if (newTotal % line.qty === 0) {
        return [{ sourceIndex: i, unitPrice: cents(newTotal / line.qty), qty: line.qty }]
      }
      // Doesn't divide evenly across this line's units — never reject the
      // sale over cent-level luck (docs/SCHEMA.md §21). Split into two
      // lines instead: most units at the floor price, the remainder
      // (r = newTotal % qty) at one cent more. (qty-r)*base + r*(base+1)
      // == qty*base + r == newTotal exactly, so Σ line totals is still
      // the line's exact discounted share, cent for cent. A serialized
      // line is always qty 1, so newTotal % 1 is always 0 and this branch
      // is never reached for one.
      const r = newTotal % line.qty
      const base = Math.floor(newTotal / line.qty)
      return [
        { sourceIndex: i, unitPrice: cents(base), qty: line.qty - r },
        { sourceIndex: i, unitPrice: cents(base + 1), qty: r },
      ]
    })

    appliedSaleDiscount = { type: saleDiscount.type, value: saleDiscount.value, amountCents: cents(amountCents) }
  }

  return { lines: resultLines, lineOverrides, saleDiscount: appliedSaleDiscount }
}
