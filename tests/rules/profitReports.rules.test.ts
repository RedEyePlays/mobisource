import { readFileSync } from 'node:fs'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, collectionGroup, doc, getDocs, setDoc } from 'firebase/firestore'
import type { Firestore } from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'

// docs/SCHEMA.md §23 — every cost-bearing read the Profit reports make
// (src/reports/profitData.ts), run exactly as the screen runs it. A staff
// account must be refused every one of them; a manager must get them all.

let testEnv: RulesTestEnvironment

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-mobisource',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  })
})

beforeEach(async () => {
  await testEnv.clearFirestore()
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'donorCosts/d1'), { purchaseCost: 40000 })
    await setDoc(doc(db, 'stockItemCosts/i1'), { allocatedCost: 20000 })
    await setDoc(doc(db, 'salesOrderLineCosts/o1'), { lineCosts: [20000] })
    await setDoc(doc(db, 'salesOrders/o1/costs/c1'), { orderId: 'o1', amountCAD: 3000 })
    await setDoc(doc(db, 'returns/r1'), { orderId: 'o1', lines: [] })
    await setDoc(doc(db, 'phoneBatchCosts/b1'), { totalCAD: 40000 })
  })
})

afterAll(async () => {
  await testEnv.cleanup()
})

const PROFIT_COST_READS: [string, (db: Firestore) => Promise<unknown>][] = [
  ['donorCosts', (db) => getDocs(collection(db, 'donorCosts'))],
  ['stockItemCosts', (db) => getDocs(collection(db, 'stockItemCosts'))],
  ['salesOrderLineCosts', (db) => getDocs(collection(db, 'salesOrderLineCosts'))],
  ['order costs (collection group)', (db) => getDocs(collectionGroup(db, 'costs'))],
  ['returns', (db) => getDocs(collection(db, 'returns'))],
  ['phoneBatchCosts', (db) => getDocs(collection(db, 'phoneBatchCosts'))],
]

describe('Profit reports data', () => {
  for (const [name, read] of PROFIT_COST_READS) {
    it(`staff can't load ${name}`, async () => {
      await assertFails(read(testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()))
    })
    it(`legacy staff:true can't load ${name}`, async () => {
      await assertFails(read(testEnv.authenticatedContext('legacy1', { staff: true }).firestore()))
    })
    it(`manager can load ${name}`, async () => {
      await assertSucceeds(read(testEnv.authenticatedContext('mgr1', { role: 'manager' }).firestore()))
    })
    it(`owner can load ${name}`, async () => {
      await assertSucceeds(read(testEnv.authenticatedContext('own1', { role: 'owner' }).firestore()))
    })
  }
})
