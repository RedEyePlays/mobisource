/**
 * docs/SCHEMA.md §7 + §22 — the exact reads the Products page and the
 * CAD/USD receiving make, with the new doc shapes (a CAD receipt, a
 * supplierId-keyed part-number mapping, an opening-stock ledger row). No new
 * collection is added; this pins that the existing rules still give staff
 * on-hand counts and units but never a cost, and that nothing is
 * client-writable.
 */
import { readFileSync } from 'node:fs'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, doc, getCountFromServer, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore'
import { afterAll, afterEach, beforeAll, beforeEach, describe, it } from 'vitest'

let testEnv: RulesTestEnvironment

const CABLE = 'MS-ACC-CABL-NEXOM-USBC1M'
const SCREEN = 'MS-SCRN-IP14P-A-PULL'

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-mobisource',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  })
})

beforeEach(async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, `bulkStock/${CABLE}`), { skuCode: CABLE, qtyOnHand: 70, lastReceivedAt: new Date(), reorderPoint: 10 })
    await setDoc(doc(db, `bulkStockCosts/${CABLE}`), { avgLandedCost: 443 })
    await setDoc(doc(db, 'stockItems/it1'), { itemId: 'it1', skuCode: SCREEN, status: 'inStock' })
    await setDoc(doc(db, 'stockItemCosts/it1'), { allocatedCost: 16925 })
    await setDoc(doc(db, 'stockMovements/open1'), {
      movementId: 'open1', at: new Date(), type: 'receive', skuCode: CABLE, itemId: '', qty: 50, unitCost: 420,
      ref: 'opening', brand: 'mobisource', note: 'counted Dec 1',
    })
    await setDoc(doc(db, 'bulkReceipts/r1'), {
      receiptId: 'r1', supplierId: 'nexom', supplier: 'NEXOM Canada', invoiceRef: 'NX-1', currency: 'CAD', fxRate: null,
      receivedAt: new Date(), shippingStatus: 'pending', shippingCurrency: null, shippingTotal: null,
      shippingTotalCAD: null, shippingAppliedAt: null, totalDiscrepancyCAD: 0, hstPaidCAD: 650,
      lines: [{ skuCode: CABLE, supplierSku: 'NX-C1', qty: 50, unitCostOriginal: 380, unitCostCAD: 380 }],
    })
    await setDoc(doc(db, 'supplierSkuMap/sid_nexom__nx-c1'), {
      supplierId: 'nexom', supplier: 'NEXOM Canada', supplierSku: 'NX-C1', skuCode: CABLE,
    })
  })
})

afterEach(async () => {
  await testEnv.clearFirestore()
})

afterAll(async () => {
  await testEnv.cleanup()
})

const staff = () => testEnv.authenticatedContext('staff1', { role: 'staff' }).firestore()
const manager = () => testEnv.authenticatedContext('manager1', { role: 'manager' }).firestore()
const owner = () => testEnv.authenticatedContext('owner1', { role: 'owner' }).firestore()

/** The Products page's per-SKU "last receipts" read. */
const receiptsHistory = (db: ReturnType<typeof staff>) =>
  getDocs(query(collection(db, 'stockMovements'), where('skuCode', '==', CABLE), where('type', '==', 'receive')))

describe('Products page reads', () => {
  it('lets staff read on-hand counts and units', async () => {
    await assertSucceeds(getDoc(doc(staff(), `bulkStock/${CABLE}`)))
    await assertSucceeds(
      getCountFromServer(query(collection(staff(), 'stockItems'), where('skuCode', '==', SCREEN), where('status', '==', 'inStock'))),
    )
    await assertSucceeds(getDocs(query(collection(staff(), 'stockItems'), where('skuCode', '==', SCREEN))))
  })

  it('denies staff every cost: avg landed cost, unit cost, and the receipts history', async () => {
    await assertFails(getDoc(doc(staff(), `bulkStockCosts/${CABLE}`)))
    await assertFails(getDocs(collection(staff(), 'bulkStockCosts')))
    await assertFails(getDoc(doc(staff(), 'stockItemCosts/it1')))
    await assertFails(receiptsHistory(staff()))
    await assertFails(getDoc(doc(staff(), 'stockMovements/open1')))
  })

  it('lets a manager read the costs and the receipts history, opening rows included', async () => {
    await assertSucceeds(getDoc(doc(manager(), `bulkStockCosts/${CABLE}`)))
    await assertSucceeds(getDoc(doc(manager(), 'stockItemCosts/it1')))
    await assertSucceeds(receiptsHistory(manager()))
    await assertSucceeds(getDoc(doc(manager(), 'stockMovements/open1')))
  })
})

describe('CAD receipts and supplierId-keyed mappings', () => {
  it('keeps a CAD receipt manager+ only', async () => {
    await assertFails(getDoc(doc(staff(), 'bulkReceipts/r1')))
    await assertSucceeds(getDoc(doc(manager(), 'bulkReceipts/r1')))
  })

  it('lets staff read a supplierId-keyed mapping (it holds no cost), like the legacy ones', async () => {
    await assertSucceeds(getDoc(doc(staff(), 'supplierSkuMap/sid_nexom__nx-c1')))
  })

  it('refuses every client write — opening stock, receipts, mappings and costs only change through callables', async () => {
    for (const db of [staff(), manager(), owner()]) {
      await assertFails(setDoc(doc(db, 'stockMovements/forged'), { ref: 'opening', qty: 50 }))
      await assertFails(setDoc(doc(db, `bulkStock/${CABLE}`), { qtyOnHand: 999 }))
      await assertFails(setDoc(doc(db, `bulkStockCosts/${CABLE}`), { avgLandedCost: 1 }))
      await assertFails(setDoc(doc(db, 'bulkReceipts/forged'), { currency: 'CAD' }))
      await assertFails(setDoc(doc(db, 'supplierSkuMap/sid_nexom__forged'), { skuCode: CABLE }))
    }
  })
})
