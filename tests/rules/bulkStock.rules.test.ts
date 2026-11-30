import { readFileSync } from 'node:fs'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest'

let testEnv: RulesTestEnvironment

const SKU_ID = 'MS-BATT-IP14P-N-AFT'
// docs/SCHEMA.md §22: avgLandedCost lives on the sibling
// bulkStockCosts/{skuCode} doc now, never here.
const BULK_DOC = {
  skuCode: SKU_ID,
  qtyOnHand: 25,
  lastReceivedAt: new Date('2026-08-31'),
  reorderPoint: 10,
}

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')

  testEnv = await initializeTestEnvironment({
    projectId: 'demo-mobisource',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host,
      port: Number(port),
    },
  })
})

afterEach(async () => {
  await testEnv.clearFirestore()
})

afterAll(async () => {
  await testEnv.cleanup()
})

describe('bulkStock rules', () => {
  it('denies an unauthenticated read', async () => {
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, `bulkStock/${SKU_ID}`)))
  })

  it('denies a read from an authenticated non-staff client', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDoc(doc(db, `bulkStock/${SKU_ID}`)))
  })

  it('allows a read from an authenticated staff client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStock/${SKU_ID}`), BULK_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertSucceeds(getDoc(doc(db, `bulkStock/${SKU_ID}`)))
  })

  it('allows a read from a legacy staff:true client (no role claim)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStock/${SKU_ID}`), BULK_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertSucceeds(getDoc(doc(db, `bulkStock/${SKU_ID}`)))
  })

  it('denies a write even from staff — bulkStock is only ever written by the receiving callable', async () => {
    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(setDoc(doc(db, `bulkStock/${SKU_ID}`), BULK_DOC))
  })
})
