import type { Firestore, WithFieldValue } from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { blendAvgLandedCost } from './blendAvgLandedCost.js'
import { cents } from './types.js'
import type { BulkStock, BulkStockCosts, Cents, Sku, StockMovement } from './types.js'

/** stockMovements.ref for every opening-stock row (docs/SCHEMA.md §7). Never a receiptId, so no receipt, supplier or HST report ever picks it up. */
export const OPENING_STOCK_REF = 'opening'

const MAX_NOTE_LENGTH = 200

export interface OpeningStockLineInput {
  skuCode?: unknown
  qty?: unknown
  /** CAD cents per unit. Required on every line; 0 only with confirmZeroCost. */
  unitCostCAD?: unknown
}

export interface AddOpeningStockInput {
  lines?: unknown
  /** Optional, e.g. "counted Dec 1". Written to every line's ledger row. */
  note?: unknown
  /** Must be true for a submission with any $0 line — a zero cost makes every later sale of those units look like pure margin. */
  confirmZeroCost?: unknown
}

interface ParsedLine {
  skuCode: string
  qty: number
  unitCostCAD: Cents
}

function parseInput(input: AddOpeningStockInput): { lines: ParsedLine[]; note: string } {
  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    throw new Error('lines must be a non-empty array.')
  }
  const seen = new Set<string>()
  const lines = (input.lines as OpeningStockLineInput[]).map((line) => {
    if (typeof line.skuCode !== 'string' || !line.skuCode) {
      throw new Error('Every line needs a skuCode.')
    }
    if (seen.has(line.skuCode)) {
      throw new Error(`Duplicate skuCode in lines: ${line.skuCode}`)
    }
    seen.add(line.skuCode)
    if (!Number.isInteger(line.qty) || (line.qty as number) <= 0) {
      throw new Error(`qty for ${line.skuCode} must be a positive integer.`)
    }
    if (line.unitCostCAD == null) {
      throw new Error(`${line.skuCode} needs a unit cost — every line does.`)
    }
    if (!Number.isInteger(line.unitCostCAD) || (line.unitCostCAD as number) < 0) {
      throw new Error(`unitCostCAD for ${line.skuCode} must be a non-negative integer (cents).`)
    }
    return { skuCode: line.skuCode, qty: line.qty as number, unitCostCAD: cents(line.unitCostCAD as number) }
  })

  const zeroCost = lines.filter((l) => l.unitCostCAD === 0)
  if (zeroCost.length > 0 && input.confirmZeroCost !== true) {
    throw new Error(
      `${zeroCost.map((l) => l.skuCode).join(', ')} ${zeroCost.length === 1 ? 'has' : 'have'} a $0 cost — confirm it, since every sale of those units will look like pure margin.`,
    )
  }

  if (input.note != null && typeof input.note !== 'string') {
    throw new Error('note must be a string.')
  }
  const note = ((input.note as string | undefined) ?? '').trim()
  if (note.length > MAX_NOTE_LENGTH) {
    throw new Error(`note must be at most ${MAX_NOTE_LENGTH} characters.`)
  }
  return { lines, note }
}

/**
 * Stock already on the shelf with no invoice (docs/SCHEMA.md §7, "Opening
 * stock"). One transaction per submission: per line, bulkStock.qtyOnHand +=
 * qty, bulkStockCosts.avgLandedCost blends exactly as receiving does, and
 * one `receive` ledger row with ref 'opening' and the note. No bulkReceipts
 * doc, no supplier, no supplierSkuMap, no HST — so it can't appear in the
 * HST input-credit report (§17) or any supplier report.
 *
 * Bulk SKUs only: harvested parts come from phones and teardowns.
 */
export async function addOpeningStock(
  db: Firestore,
  rawInput: AddOpeningStockInput,
): Promise<{ lines: { skuCode: string; qty: number }[] }> {
  const { lines, note } = parseInput(rawInput)

  return db.runTransaction(async (tx) => {
    const skuSnaps = await Promise.all(lines.map((l) => tx.get(db.collection('skus').doc(l.skuCode))))
    const stockRefs = lines.map((l) => db.collection('bulkStock').doc(l.skuCode))
    const stockSnaps = await Promise.all(stockRefs.map((ref) => tx.get(ref)))
    const costRefs = lines.map((l) => db.collection('bulkStockCosts').doc(l.skuCode))
    const costSnaps = await Promise.all(costRefs.map((ref) => tx.get(ref)))

    skuSnaps.forEach((snap, i) => {
      if (!snap.exists) throw new Error(`SKU not found: ${lines[i].skuCode}`)
      const sku = snap.data() as Sku
      if (!sku.active) throw new Error(`${lines[i].skuCode} is not an active SKU.`)
      if (sku.trackingMode !== 'bulk') {
        throw new Error(
          `${lines[i].skuCode} is tracked per unit — opening stock is for bulk SKUs only. Harvested parts come from phones and teardowns.`,
        )
      }
    })

    lines.forEach((line, i) => {
      const existingStock = stockSnaps[i].exists ? (stockSnaps[i].data() as BulkStock) : null
      const existingCosts = costSnaps[i].exists ? (costSnaps[i].data() as BulkStockCosts) : null

      const avgLandedCost = blendAvgLandedCost(
        existingStock && existingCosts
          ? { qtyOnHand: existingStock.qtyOnHand, avgLandedCost: existingCosts.avgLandedCost }
          : null,
        line.qty,
        line.unitCostCAD,
      )

      const stock: WithFieldValue<BulkStock> = {
        skuCode: line.skuCode,
        qtyOnHand: (existingStock?.qtyOnHand ?? 0) + line.qty,
        // Nothing was received from a supplier: keep the last real receipt's date.
        lastReceivedAt: existingStock?.lastReceivedAt ?? FieldValue.serverTimestamp(),
        reorderPoint: existingStock?.reorderPoint ?? 0,
      }
      tx.set(stockRefs[i], stock)

      const costs: WithFieldValue<BulkStockCosts> = { avgLandedCost }
      tx.set(costRefs[i], costs)

      const movementRef = db.collection('stockMovements').doc()
      const movement: WithFieldValue<StockMovement> = {
        movementId: movementRef.id,
        at: FieldValue.serverTimestamp(),
        type: 'receive',
        skuCode: line.skuCode,
        itemId: '',
        qty: line.qty,
        unitCost: line.unitCostCAD,
        ref: OPENING_STOCK_REF,
        brand: 'mobisource',
        note,
      }
      tx.set(movementRef, movement)
    })

    return { lines: lines.map((l) => ({ skuCode: l.skuCode, qty: l.qty })) }
  })
}
