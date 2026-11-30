import { readFileSync } from 'node:fs'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, collectionGroup, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest'

let testEnv: RulesTestEnvironment

const ORDER_ID = 'order1'
const COST_ID = 'cost1'
const COST_DOC = {
  costId: COST_ID,
  orderId: ORDER_ID,
  type: 'shipping',
  currency: 'CAD',
  amount: 3500,
  amountCAD: 3500,
  note: 'Courier to buyer',
  addedAt: new Date('2026-09-01'),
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

describe('salesOrders/{orderId}/costs rules', () => {
  it('denies an unauthenticated read', async () => {
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, `salesOrders/${ORDER_ID}/costs/${COST_ID}`)))
  })

  it('denies a read from an authenticated non-staff client', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDoc(doc(db, `salesOrders/${ORDER_ID}/costs/${COST_ID}`)))
  })

  it('denies a read from a staff client — sale costs are manager+ only (docs/SCHEMA.md §22)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `salesOrders/${ORDER_ID}/costs/${COST_ID}`), COST_DOC)
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDoc(doc(db, `salesOrders/${ORDER_ID}/costs/${COST_ID}`)))
  })

  it('allows a read from an authenticated manager client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `salesOrders/${ORDER_ID}/costs/${COST_ID}`), COST_DOC)
    })

    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDoc(doc(db, `salesOrders/${ORDER_ID}/costs/${COST_ID}`)))
  })

  it('denies a write even from staff — costs are only added through addOrderCost', async () => {
    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(setDoc(doc(db, `salesOrders/${ORDER_ID}/costs/${COST_ID}`), COST_DOC))
  })

  it('allows a manager to read costs across every order via a collectionGroup query', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `salesOrders/${ORDER_ID}/costs/${COST_ID}`), COST_DOC)
      await setDoc(doc(ctx.firestore(), `salesOrders/order2/costs/cost2`), { ...COST_DOC, orderId: 'order2' })
    })

    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDocs(collectionGroup(db, 'costs')))
  })

  it('denies staff a collectionGroup query on costs', async () => {
    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDocs(collectionGroup(db, 'costs')))
  })

  it('denies a collectionGroup query on costs for a non-staff client', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDocs(collectionGroup(db, 'costs')))
  })

  it('denies a read of the parent salesOrders doc alongside costs for non-staff, keeping the two independent', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDocs(collection(db, `salesOrders/${ORDER_ID}/costs`)))
  })
})
