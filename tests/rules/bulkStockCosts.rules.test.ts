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
const BULK_COSTS_DOC = { avgLandedCost: 1500 }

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

describe('bulkStockCosts rules', () => {
  it('denies an unauthenticated read', async () => {
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('denies a read from an authenticated non-staff client', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('denies a read from a staff client — this is exactly the data staff must never see', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStockCosts/${SKU_ID}`), BULK_COSTS_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('denies a read from a legacy staff:true client (no role claim)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStockCosts/${SKU_ID}`), BULK_COSTS_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('allows a read from an authenticated manager client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStockCosts/${SKU_ID}`), BULK_COSTS_DOC)
    })

    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('allows a read from an authenticated owner client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `bulkStockCosts/${SKU_ID}`), BULK_COSTS_DOC)
    })

    const db = testEnv.authenticatedContext('owner1', { role: 'owner' }).firestore()
    await assertSucceeds(getDoc(doc(db, `bulkStockCosts/${SKU_ID}`)))
  })

  it('denies a write even from an owner — only written by the receiving/confirmOrder callables', async () => {
    const db = testEnv.authenticatedContext('owner1', { role: 'owner' }).firestore()
    await assertFails(setDoc(doc(db, `bulkStockCosts/${SKU_ID}`), BULK_COSTS_DOC))
  })
})
