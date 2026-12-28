import { cents } from './types.js'
import type { Cents } from './types.js'

/**
 * docs/SCHEMA.md §7 — the weighted-average landed cost after adding `qty`
 * units at `unitCost` to bulk stock. `existing` is null when there is no
 * prior bulkStock + bulkStockCosts pair; the new units then set the
 * average outright. Used by receiveBulkShipment and addOpeningStock alike,
 * so opening stock blends exactly as receiving does.
 */
export function blendAvgLandedCost(
  existing: { qtyOnHand: number; avgLandedCost: Cents } | null,
  qty: number,
  unitCost: Cents,
): Cents {
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error('qty must be a positive integer.')
  }
  if (!existing) return unitCost
  const newQtyOnHand = existing.qtyOnHand + qty
  if (newQtyOnHand <= 0) {
    throw new Error(`Blending ${qty} units into a stock of ${existing.qtyOnHand} leaves nothing on hand.`)
  }
  return cents(Math.round((existing.qtyOnHand * existing.avgLandedCost + qty * unitCost) / newQtyOnHand))
}
