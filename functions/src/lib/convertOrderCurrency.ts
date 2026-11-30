import { proportionalSplit } from './proportionalSplit.js'
import { cents, foreignCents, type Cents, type ForeignCents } from './types.js'

export interface ConvertOrderLinesInput {
  /** One entry per order line, in USD cents — a USD order is serialized-only, so qty is always 1 and each line's amount is also its total. */
  lineAmountsOriginal: ForeignCents[]
  fxRate: number
}

export interface ConvertOrderLinesResult {
  /** Σ lineAmountsOriginal — the USD subtotal the CAD figures below were converted from. */
  subtotalOriginal: ForeignCents
  /** The USD subtotal converted to CAD exactly once. */
  subtotalCAD: Cents
  /** subtotalCAD spread back across lines in proportion to lineAmountsOriginal — never each line converted separately — so these always sum to exactly subtotalCAD. */
  lineAmountsCAD: Cents[]
}

/**
 * Converts a USD order's line prices to CAD, per docs/SCHEMA.md §20. The
 * USD subtotal is converted to CAD once, then that CAD total is spread
 * back across lines in proportion to their USD amounts — the same method
 * splitPhoneBatchCost uses for a USD phone batch (§19), via the same
 * shared proportionalSplit helper, so several independently-rounded
 * conversions never fail to add up to one.
 */
export function convertOrderLinesToCAD({
  lineAmountsOriginal,
  fxRate,
}: ConvertOrderLinesInput): ConvertOrderLinesResult {
  if (!Array.isArray(lineAmountsOriginal) || lineAmountsOriginal.length === 0) {
    throw new Error('lineAmountsOriginal must be a non-empty array.')
  }
  for (const amount of lineAmountsOriginal) {
    if (!Number.isInteger(amount) || amount < 0) {
      throw new Error('Each line amount must be a non-negative integer (cents).')
    }
  }
  if (!(typeof fxRate === 'number' && fxRate > 0)) {
    throw new Error('fxRate must be a positive number.')
  }

  const subtotalOriginal = foreignCents(lineAmountsOriginal.reduce((sum, amount) => sum + amount, 0))
  const subtotalCAD = cents(Math.round(subtotalOriginal * fxRate))
  const lineAmountsCAD = proportionalSplit(subtotalCAD, lineAmountsOriginal)

  return { subtotalOriginal, subtotalCAD, lineAmountsCAD }
}
