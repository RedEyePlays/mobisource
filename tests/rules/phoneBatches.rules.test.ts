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

const BATCH_ID = 'batch1'
// docs/SCHEMA.md §22: fxRate/totalPaid/totalCAD live on the sibling
// phoneBatchCosts/{batchId} doc now, never here (moot for read access today
// since the whole phoneBatches collection is already manager+ only, but
// kept split for consistency and the no-cost-field-after-write test).
const BATCH_DOC = {
  batchId: BATCH_ID,
  supplierId: 'supplier1',
  supplierName: 'Ali Wholesale',
  currency: 'CAD',
  phoneCount: 3,
  donorIds: ['donor1', 'donor2', 'donor3'],
  notes: '',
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

describe('phoneBatches rules', () => {
  it('denies an unauthenticated read', async () => {
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, `phoneBatches/${BATCH_ID}`)))
  })

  it('denies a read from an authenticated non-staff client', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDoc(doc(db, `phoneBatches/${BATCH_ID}`)))
  })

  it('denies a read from a staff client — phone batches are manager+ only (docs/SCHEMA.md §22)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `phoneBatches/${BATCH_ID}`), BATCH_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDoc(doc(db, `phoneBatches/${BATCH_ID}`)))
  })

  it('denies a read from a legacy staff:true client (no role claim)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `phoneBatches/${BATCH_ID}`), BATCH_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(getDoc(doc(db, `phoneBatches/${BATCH_ID}`)))
  })

  it('allows a read from an authenticated manager client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `phoneBatches/${BATCH_ID}`), BATCH_DOC)
    })

    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDoc(doc(db, `phoneBatches/${BATCH_ID}`)))
  })

  it('denies a write even from staff — only written by receivePhoneBatch', async () => {
    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(setDoc(doc(db, `phoneBatches/${BATCH_ID}`), BATCH_DOC))
  })
})
