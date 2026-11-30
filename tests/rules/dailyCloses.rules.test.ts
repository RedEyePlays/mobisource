import { readFileSync } from 'node:fs'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc } from 'firebase/firestore'
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest'

let testEnv: RulesTestEnvironment

function closeDoc(closedAt: Date) {
  return {
    date: '2026-08-31',
    from: new Date('2026-08-31T04:00:00Z'),
    to: new Date('2026-09-01T04:00:00Z'),
    cashSalesTotal: 12000,
    cardSalesTotal: 8000,
    eTransferSalesTotal: 4000,
    countedCash: 12000,
    cashVariance: 0,
    closedAt,
  }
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

describe('dailyCloses rules', () => {
  it('denies an unauthenticated read', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date()))
    })
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  it('denies a read from an authenticated non-staff client', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date()))
    })
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  // "Daily close: today" is staff-level, "history" is manager+ (brief's
  // role table) — but there's no cost field to split out here, both views
  // read the exact same fields. Rules can't format request.time into a
  // calendar-date string to compare against the doc's own `date`, so
  // "today" is approximated as "closed within the last 24 hours": generous
  // enough a cashier can always read back the till they just closed,
  // tight enough that a prior business day reliably reads as history.
  it('allows staff to read a close from within the last 24 hours ("today")', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date()))
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertSucceeds(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  it('denies staff a close from more than 24 hours ago ("history")', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date(Date.now() - 25 * 60 * 60 * 1000)))
    })

    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  it('denies staff from listing the collection at all, even for just today', async () => {
    const db = testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
    await assertFails(getDocs(collection(db, 'dailyCloses')))
  })

  it('denies a legacy staff:true client a close from more than 24 hours ago', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date(Date.now() - 25 * 60 * 60 * 1000)))
    })

    const db = testEnv.authenticatedContext('staff1', { staff: true }).firestore()
    await assertFails(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  it('allows a manager to read any close regardless of age', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'dailyCloses/2026-08-31'), closeDoc(new Date(Date.now() - 25 * 60 * 60 * 1000)))
    })

    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDoc(doc(db, 'dailyCloses/2026-08-31')))
  })

  it('allows a manager to list the collection', async () => {
    const db = testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
    await assertSucceeds(getDocs(collection(db, 'dailyCloses')))
  })

  it('denies a write even from an owner — closes are only ever written by closeDay', async () => {
    const db = testEnv.authenticatedContext('owner1', { role: 'owner' }).firestore()
    await assertFails(setDoc(doc(db, 'dailyCloses/2026-08-31'), closeDoc(new Date())))
  })
})
