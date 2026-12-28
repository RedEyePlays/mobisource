// Creates part SKUs from a supplier invoice's CSV, so a 40–50 line PI
// doesn't mean 40–50 trips through the SKU form. Dry run by default: it
// prints the full plan — create, skip, reject — and writes nothing unless
// --commit is passed.
//
// CSV columns (header row required, names case-insensitive):
//   skuCode          required, MS-{PART}-{MODEL}-{GRADE}, e.g. MS-SCRN-IP13P-INC
//   trackingMode     optional, bulk | serialized — blank or absent means bulk
//                    (imported aftermarket parts are never serialized)
//   listPriceRetail, listPriceTier1, listPriceTier2, listPriceTier3,
//   expectedResale   optional, dollars as typed ("22.00", "22.5"); blank
//                    or absent means 0
//
// Rules:
//   - Each skuCode is split into PART/MODEL/GRADE, regenerated with the same
//     generator createSku uses, and must match the input exactly — a
//     mismatch is a typo, so the row is rejected and nothing is created.
//   - Each row prints as "iPhone 13 Pro · Screen · Incell" so a human can
//     catch a code that is well-formed but wrong. A model with no label
//     prints a warning (usually a typo, not a new model).
//   - Nothing becomes sellable until it's fully priced: a row is created
//     active only if all four list prices are above $0. Anything less lands
//     inactive (active: false) — the same rule activateSku enforces, so once
//     the missing prices are set in the app it can be activated.
//   - Idempotent: a SKU that already exists is skipped, never changed.
//   - Each SKU is its own transaction. If something fails part-way, the run
//     stops, prints what was already created, and exits non-zero. Nothing
//     is rolled back; fix the CSV and re-run — what landed is skipped.
//
// Emulator (default, safe):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/importSkus.ts pi.csv
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx tsx scripts/importSkus.ts pi.csv --commit
//
// Production — dry run first, then the same command with --commit. The
// service account needs write access to Firestore (Cloud Datastore User);
// the dry run alone only reads:
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     npx tsx scripts/importSkus.ts pi.csv --production [--commit]

import { readFileSync } from 'node:fs'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { formatCents } from './lib/formatCents'
import { buildImportPlan, commitImportPlan, ImportAbortedError } from './lib/skuImportRun'
import type { PlannedRow } from './lib/skuImport'

const args = process.argv.slice(2)
const isProduction = args.includes('--production')
const commit = args.includes('--commit')
const csvPath = args.find((a) => !a.startsWith('--'))

if (!csvPath) {
  console.error('Usage: npx tsx scripts/importSkus.ts <file.csv> [--commit] [--production]')
  process.exit(1)
}
if (!isProduction && !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error(
    'FIRESTORE_EMULATOR_HOST is not set — refusing to run. Point it at the emulator, or pass ' +
      '--production with real credentials to import into the live project.',
  )
  process.exit(1)
}
if (isProduction && process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('FIRESTORE_EMULATOR_HOST is set but --production was passed — unset it to target the real project.')
  process.exit(1)
}

function describe(row: PlannedRow): string {
  if (row.action === 'reject') return `line ${row.line}  ${row.skuCode || '(blank)'}  — ${row.reason}`
  const base = `line ${row.line}  ${row.skuCode}  ${row.label}`
  if (row.action === 'skip') return `${base}  — ${row.reason}`
  const i = row.input
  const prices = `retail ${formatCents(i.listPriceRetail)} · tiers ${formatCents(i.listPriceTier1)}/${formatCents(i.listPriceTier2)}/${formatCents(i.listPriceTier3)} · resale ${formatCents(i.expectedResale)}`
  return `${base}  ${i.trackingMode}  ${i.active ? 'active' : 'INACTIVE (not fully priced)'}  ${prices}`
}

const MARK = { create: '+', skip: '=', reject: '✗' } as const

async function main() {
  const app = initializeApp(isProduction ? {} : { projectId: 'demo-mobisource' })
  const db = getFirestore(app)
  const csv = readFileSync(csvPath!, 'utf8')

  const plan = await buildImportPlan(db, csv)
  const toCreate = plan.rows.filter((r) => r.action === 'create')
  const toSkip = plan.rows.filter((r) => r.action === 'skip')
  const rejected = plan.rows.filter((r) => r.action === 'reject')
  const inactive = toCreate.filter((r) => r.action === 'create' && !r.input.active)

  console.log(`${commit ? 'COMMIT' : 'DRY RUN — nothing will be written'} · ${isProduction ? 'production' : 'emulator'} · ${csvPath}`)
  for (const w of plan.warnings) console.log(`  ! ${w}`)
  console.log('')
  for (const row of plan.rows) {
    console.log(`  ${MARK[row.action]} ${describe(row)}`)
    for (const w of row.warnings) console.log(`      ! ${w}`)
  }
  console.log('')

  if (!commit) {
    console.log(
      `Plan: ${toCreate.length} to create (${inactive.length} inactive pending pricing), ${toSkip.length} to skip, ${rejected.length} rejected.`,
    )
    if (inactive.length) console.log(`Would land inactive: ${inactive.map((r) => r.skuCode).join(', ')}`)
    console.log('Re-run with --commit to write.')
    return
  }

  try {
    const result = await commitImportPlan(db, plan, (row, outcome) => {
      console.log(`  ${outcome === 'created' ? 'created' : 'skipped (appeared meanwhile)'}  ${row.skuCode}`)
    })
    const createdInactive = result.created.filter((r) => r.action === 'create' && !r.input.active)
    console.log('')
    console.log(
      `Created ${result.created.length}, skipped ${toSkip.length + result.skipped.length}, rejected ${rejected.length}; ${createdInactive.length} inactive pending pricing.`,
    )
    if (createdInactive.length) console.log(`Inactive pending pricing: ${createdInactive.map((r) => r.skuCode).join(', ')}`)
    if (rejected.length) console.log(`Rejected rows were not created — fix them and re-run: lines ${rejected.map((r) => r.line).join(', ')}.`)
  } catch (err) {
    if (err instanceof ImportAbortedError) {
      console.error('')
      console.error(`ABORTED at ${err.message}`)
      console.error(
        err.created.length
          ? `Already created before the failure (kept — not rolled back): ${err.created.map((r) => r.skuCode).join(', ')}`
          : 'Nothing was created before the failure.',
      )
      console.error('Fix the problem and re-run; rows that landed will be skipped.')
      process.exit(1)
    }
    throw err
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
