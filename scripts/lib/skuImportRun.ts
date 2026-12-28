// Firestore side of scripts/importSkus.ts: look up which codes already
// exist, then (on --commit) create the rest through createSku — the same
// validation and transaction the app's callable uses. Kept apart from the
// CLI so functions/test/skus.integration.test.ts can drive it against the
// emulator.

import type { Firestore } from 'firebase-admin/firestore'
import { createSku } from '../../functions/src/lib/skus.js'
import { decomposePartSkuCode, planImport } from './skuImport'
import type { ImportPlan, PlannedRow } from './skuImport'

/** Reads the plan's candidate codes in batches and returns the ones already in `skus`. Read-only. */
export async function existingSkuCodes(db: Firestore, skuCodes: string[]): Promise<Set<string>> {
  const unique = [...new Set(skuCodes)]
  const found = new Set<string>()
  for (let i = 0; i < unique.length; i += 100) {
    const refs = unique.slice(i, i + 100).map((code) => db.collection('skus').doc(code))
    const snaps = await db.getAll(...refs)
    for (const snap of snaps) if (snap.exists) found.add(snap.id)
  }
  return found
}

/** The dry-run plan: what --commit would create, skip and reject. Reads only. */
export async function buildImportPlan(db: Firestore, csvText: string): Promise<ImportPlan> {
  // A first pass with nothing existing just to learn which codes are
  // well-formed enough to look up; the real plan uses what's in Firestore.
  const candidates = planImport(csvText, new Set())
    .rows.filter((r) => r.action === 'create')
    .map((r) => r.skuCode)
  return planImport(csvText, await existingSkuCodes(db, candidates))
}

export class ImportAbortedError extends Error {
  constructor(
    message: string,
    /** Rows that were created before the failure — each its own committed transaction, not rolled back. */
    readonly created: PlannedRow[],
    readonly failedRow: PlannedRow,
  ) {
    super(message)
  }
}

export interface CommitResult {
  created: PlannedRow[]
  /** Rows that turned out to exist by the time they were created (someone else got there first). */
  skipped: PlannedRow[]
}

/**
 * Creates every 'create' row, one createSku transaction each. "already
 * exists" is the only error tolerated (counted as skipped, so a re-run after
 * a fix just carries on). Any other error stops the run with an
 * ImportAbortedError carrying what already landed — there is no rollback;
 * re-running is safe.
 */
export async function commitImportPlan(
  db: Firestore,
  plan: ImportPlan,
  onRow: (row: PlannedRow, outcome: 'created' | 'skipped') => void = () => {},
): Promise<CommitResult> {
  const created: PlannedRow[] = []
  const skipped: PlannedRow[] = []
  for (const row of plan.rows) {
    if (row.action !== 'create') continue
    // Re-check the checksum right before writing — cheap, and createSku
    // generating anything else would mean the plan is stale.
    if (!decomposePartSkuCode(row.skuCode).ok) {
      throw new ImportAbortedError(`line ${row.line}: ${row.skuCode} no longer decomposes cleanly.`, created, row)
    }
    try {
      const result = await createSku(db, row.input)
      if (result.skuCode !== row.skuCode) {
        throw new Error(`createSku generated ${result.skuCode}, expected ${row.skuCode}.`)
      }
      created.push(row)
      onRow(row, 'created')
    } catch (err) {
      const message = (err as Error).message
      if (message === `${row.skuCode} already exists.`) {
        skipped.push(row)
        onRow(row, 'skipped')
        continue
      }
      throw new ImportAbortedError(`line ${row.line} (${row.skuCode}): ${message}`, created, row)
    }
  }
  return { created, skipped }
}
