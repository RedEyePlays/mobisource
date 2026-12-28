// Dev-only: extra emulator data so the redesign screenshots (scripts/
// screenshot.ts) show realistic density — quick-add tiles, bulk stock with
// one low SKU, parked sales, sales today and yesterday with no close,
// stock with bins and suppliers, a receipt with shipping pending, and an
// owner/manager/staff account. Run after `scripts/seed.ts`, against the
// emulator only:
//
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
//     npx tsx scripts/screenshotSeed.ts
//
// Writes with the admin SDK, bypassing rules and callables — fixtures, not
// app behaviour. Refuses to run without both emulator hosts set.
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.error('Emulator hosts are not set — refusing to run.')
  process.exit(1)
}

const app = initializeApp({ projectId: 'demo-mobisource' })
const db = getFirestore(app)
const auth = getAuth(app)

const now = new Date()
function at(daysAgo: number, hour: number, minute = 0) {
  return Timestamp.fromDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute))
}

async function user(email: string, role: string, displayName: string) {
  const u = await auth
    .createUser({ email, password: 'password123', displayName })
    .catch(() => auth.getUserByEmail(email))
  await auth.setCustomUserClaims(u.uid, { role })
}

interface AccessoryInput {
  code: string
  no: number
  brand: string
  name: string
  category: 'CABL' | 'ADPT' | 'CASE' | 'PROT' | 'BATT'
  price: number
  cost: number
  qty: number
  reorder: number
}

const ACCESSORIES: AccessoryInput[] = [
  { code: 'ACC-CABL-NEXOM-USBC1M', no: 10031, brand: 'NEXOM', name: 'USB-C cable 1m', category: 'CABL', price: 1695, cost: 420, qty: 84, reorder: 20 },
  { code: 'ACC-ADPT-NEXOM-20W', no: 10032, brand: 'NEXOM', name: '20W USB-C adapter', category: 'ADPT', price: 2495, cost: 780, qty: 41, reorder: 10 },
  { code: 'ACC-PROT-GLASS-IP15', no: 10040, brand: 'Spigen', name: 'Tempered glass · iPhone 15', category: 'PROT', price: 995, cost: 120, qty: 120, reorder: 30 },
  { code: 'ACC-CASE-CLEAR-IP15P', no: 10041, brand: 'Spigen', name: 'Clear case · iPhone 15 Pro', category: 'CASE', price: 1495, cost: 260, qty: 36, reorder: 10 },
  { code: 'ACC-PROT-GLASS-IP14P', no: 10039, brand: 'Spigen', name: 'Tempered glass · iPhone 14 Pro', category: 'PROT', price: 995, cost: 120, qty: 6, reorder: 10 },
]

async function main() {
  await user('owner@test.local', 'owner', 'Red Owner')
  await user('manager@test.local', 'manager', 'Mia Manager')
  await user('staff@test.local', 'staff', 'Sam Staff')

  const b = db.batch()

  for (const a of ACCESSORIES) {
    b.set(db.doc(`skus/${a.code}`), {
      skuCode: a.code, kind: 'accessory', skuNumber: a.no, brand: a.brand, displayName: a.name, category: a.category,
      variant: '', barcode: null, trackingMode: 'bulk', listPriceRetail: a.price, listPriceTier1: a.price,
      listPriceTier2: a.price, listPriceTier3: a.price, active: true, quickAdd: true,
    })
    b.set(db.doc(`bulkStock/${a.code}`), { skuCode: a.code, qtyOnHand: a.qty, lastReceivedAt: at(9, 10), reorderPoint: a.reorder })
    b.set(db.doc(`bulkStockCosts/${a.code}`), { avgLandedCost: a.cost })
  }
  // Number the seed's part SKUs and put two on quick-add.
  const partNumbers: [string, number, boolean][] = [
    ['MS-SCRN-IP14P-A-PULL', 10001, true],
    ['MS-SCRN-IP14P-B-PULL', 10007, false],
    ['MS-BATT-IP14P-N-AFT', 10005, true],
    ['MS-SCRN-IP14P-N-AFT', 10006, false],
    ['MS-HOUSASM-IP14P-A-PULL', 10003, false],
    ['MS-CAMR-IP14P-A-PULL', 10004, false],
    ['MS-CAMF-IP14P-A-PULL', 10013, false],
    ['MS-CHRG-IP14P-A-PULL', 10014, false],
  ]
  for (const [code, no, quickAdd] of partNumbers) b.set(db.doc(`skus/${code}`), { skuNumber: no, quickAdd }, { merge: true })
  b.set(db.doc('bulkStock/MS-BATT-IP14P-N-AFT'), { skuCode: 'MS-BATT-IP14P-N-AFT', qtyOnHand: 42, lastReceivedAt: at(12, 10), reorderPoint: 10 })
  b.set(db.doc('bulkStockCosts/MS-BATT-IP14P-N-AFT'), { avgLandedCost: 1400 })
  b.set(db.doc('bulkStock/MS-SCRN-IP14P-N-AFT'), { skuCode: 'MS-SCRN-IP14P-N-AFT', qtyOnHand: 6, lastReceivedAt: at(20, 10), reorderPoint: 10 })
  b.set(db.doc('bulkStockCosts/MS-SCRN-IP14P-N-AFT'), { avgLandedCost: 3900 })

  // Phones from a batch and a walk-in, with parts on the shelf in bins.
  b.set(db.doc('suppliers/ali'), { supplierId: 'ali', name: 'Ali Wholesale', country: 'CN', contact: {}, notes: '', active: true })
  b.set(db.doc('phoneBatches/b19'), {
    batchId: 'b19', supplierId: 'ali', supplierName: 'Ali Wholesale', purchaseDate: at(11, 10), currency: 'USD',
    phoneCount: 3, donorIds: ['s1', 's2', 's3'], notes: '', createdAt: at(11, 10),
  })
  b.set(db.doc('phoneBatchCosts/b19'), { fxRate: 1.37, totalPaid: 87500, totalCAD: 119875 })
  const donors: [string, string, string, string, number, string, number][] = [
    ['s1', 'IP14P', 'A', 'ali', 11, 'tornDown', 40000],
    ['s2', 'IP14P', 'B', 'ali', 11, 'intact', 38000],
    ['s3', 'IP14P', 'A', 'ali', 11, 'intact', 41875],
    ['w1', 'IP14P', 'B', '', 18, 'tornDown', 30000],
  ]
  for (const [id, model, condition, supplierId, daysAgo, status, cost] of donors) {
    b.set(db.doc(`donors/${id}`), {
      model, imei: `3567890123${id.padStart(5, '0')}`, imeiBlankReason: '', purchaseDate: at(daysAgo, 10), source: supplierId ? 'china' : 'trade-in',
      supplierRef: supplierId ? 'Ali Wholesale' : '', supplierId, batchId: supplierId ? 'b19' : '', condition, status,
      teardownId: status === 'tornDown' ? `t-${id}` : '', resoldBuyerId: '', notes: '',
    })
    b.set(db.doc(`donorCosts/${id}`), { purchaseCost: cost, purchaseCurrency: 'CAD', fxRateUsed: null, resoldPrice: null, resoldDate: null })
  }
  const items: [string, string, string, string, string, number, number][] = [
    ['it1', 's1', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-14', 16925, 11],
    ['it2', 's1', 'MS-HOUSASM-IP14P-A-PULL', 'A', 'C-02', 14925, 11],
    ['it3', 'w1', 'MS-CAMR-IP14P-A-PULL', 'A', 'A-07', 4615, 18],
    ['it4', 'w1', 'MS-SCRN-IP14P-B-PULL', 'B', 'B-15', 12180, 18],
    ['it5', 's1', 'MS-CAMF-IP14P-A-PULL', 'A', 'A-03', 1860, 39],
    ['it6', 'w1', 'MS-CHRG-IP14P-A-PULL', 'C', '', 0, 64],
    // Five more grade-A screens, so one serialized product has 6 units on the shelf.
    ['it7', 's1', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-14', 16925, 11],
    ['it8', 's3', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-14', 17100, 9],
    ['it9', 'w1', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-16', 15200, 34],
    ['it10', 's1', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-16', 16925, 62],
    ['it11', 's3', 'MS-SCRN-IP14P-A-PULL', 'A', 'B-14', 17100, 4],
  ]
  for (const [id, donorId, sku, grade, location, cost, daysAgo] of items) {
    b.set(db.doc(`stockItems/${id}`), {
      itemId: id, skuCode: sku, donorId, grade, status: id === 'it6' ? 'scrapped' : id === 'it3' ? 'reserved' : 'inStock',
      location, createdAt: at(daysAgo, 11), soldPrice: null, soldDate: null, buyerId: '',
    })
    b.set(db.doc(`stockItemCosts/${id}`), { allocatedCost: cost })
  }

  b.set(db.doc('buyers/walkin'), { buyerId: 'walkin', name: 'Walk-in', type: 'retail', tier: 'standard', terms: 'prepay', contact: {}, taxStatus: 'taxable', country: 'CA' })
  b.set(db.doc('buyers/fixit'), { buyerId: 'fixit', name: 'FixIt Brampton', type: 'repairShop', tier: 'preferred', terms: 'net15', contact: {}, taxStatus: 'taxable', country: 'CA' })
  b.set(db.doc('buyers/dubai'), { buyerId: 'dubai', name: 'Dubai Parts LLC', type: 'exporter', tier: 'partner', terms: 'prepay', contact: {}, taxStatus: 'zeroRated', country: 'AE' })

  // Sales today, yesterday (no close), and two parked quotes.
  const sale = (id: string, buyerId: string, when: Timestamp | null, status: string, lines: { skuCode: string; qty: number; unitPrice: number; unitCost: number; itemId?: string }[], country = 'CA') => {
    const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0)
    const tax = country === 'CA' ? Math.round(subtotal * 0.13) : 0
    b.set(db.doc(`salesOrders/${id}`), {
      orderId: id, buyerId, lines: lines.map(({ unitCost, ...l }) => ({ ...l, listUnitPrice: l.unitPrice })),
      subtotal, tax, taxRateBps: country === 'CA' ? 1300 : 0, taxStatus: country === 'CA' ? 'taxable' : 'zeroRated',
      ...(when ? { buyerCountry: country } : {}), total: subtotal + tax, status, createdAt: when ?? at(status === 'quoted' ? 3 : 0, 9),
      confirmedAt: when, paymentMethod: when ? 'card' : null, payments: when ? [{ method: 'card', amount: subtotal + tax }] : [],
      currency: 'CAD', fxRate: null, subtotalOriginal: null,
    })
    b.set(db.doc(`salesOrderLineCosts/${id}`), { lineCosts: lines.map((l) => l.unitCost) })
  }
  sale('t1', 'walkin', at(0, 11, 5), 'confirmed', [{ skuCode: 'MS-BATT-IP14P-N-AFT', qty: 2, unitPrice: 3500, unitCost: 1400 }])
  sale('t2', 'dubai', at(0, 12, 20), 'paid', [{ skuCode: 'ACC-ADPT-NEXOM-20W', qty: 4, unitPrice: 2200, unitCost: 780 }], 'AE')
  sale('t3', 'walkin', at(0, 13, 58), 'confirmed', [{ skuCode: 'ACC-CABL-NEXOM-USBC1M', qty: 2, unitPrice: 1695, unitCost: 420 }])
  sale('t4', 'fixit', at(0, 14, 15), 'confirmed', [
    { skuCode: 'MS-SCRN-IP14P-N-AFT', qty: 3, unitPrice: 6300, unitCost: 3900 },
    { skuCode: 'ACC-PROT-GLASS-IP14P', qty: 5, unitPrice: 995, unitCost: 120 },
  ])
  for (let d = 1; d <= 13; d++) {
    sale(`h${d}`, d % 3 ? 'walkin' : 'fixit', at(d, 15), 'confirmed', [
      { skuCode: 'ACC-CABL-NEXOM-USBC1M', qty: 1 + (d % 4), unitPrice: 1695, unitCost: 420 },
      { skuCode: 'MS-BATT-IP14P-N-AFT', qty: 1 + (d % 2), unitPrice: 3500, unitCost: 1400 },
    ])
  }
  sale('q1', 'fixit', null, 'quoted', [{ skuCode: 'MS-SCRN-IP14P-N-AFT', qty: 2, unitPrice: 11000, unitCost: 3900 }])
  sale('q2', 'walkin', null, 'quoted', [
    { skuCode: 'ACC-CABL-NEXOM-USBC1M', qty: 1, unitPrice: 1695, unitCost: 420 },
    { skuCode: 'ACC-PROT-GLASS-IP15', qty: 6, unitPrice: 995, unitCost: 120 },
  ])

  b.set(db.doc('bulkReceipts/INV-4471'), {
    receiptId: 'INV-4471', supplier: 'Ali Wholesale', invoiceRef: 'INV-4471', fxRate: 1.37, receivedAt: at(5, 10),
    shippingStatus: 'pending', shippingCurrency: null, shippingTotal: null, shippingTotalCAD: null, shippingAppliedAt: null,
    totalDiscrepancyCAD: 0, hstPaidCAD: 0,
    lines: [{ skuCode: 'ACC-CABL-NEXOM-USBC1M', supplierSku: 'NX-C1', qty: 50, unitCostUSD: 300, unitCostCAD: 411, shippingOverrideCurrency: null, shippingOverrideAmount: null, shippingOverrideAmountCAD: null, shippingAllocatedCAD: 0, landedCostCAD: 411, unitsCorrected: null, discrepancyCAD: null }],
  })

  // The cable's stock came from three places: opening stock (no invoice),
  // an old USD receipt from before receipts had a currency (INV-4471, above,
  // shipping still pending), and a CAD receipt from a supplier on the list.
  b.set(db.doc('suppliers/nexom'), { supplierId: 'nexom', name: 'NEXOM Canada', country: 'CA', contact: {}, notes: '', active: true })
  b.set(db.doc('bulkReceipts/NX-881'), {
    receiptId: 'NX-881', supplierId: 'nexom', supplier: 'NEXOM Canada', invoiceRef: 'NX-881', currency: 'CAD', fxRate: null,
    receivedAt: at(2, 10), shippingStatus: 'included', shippingCurrency: 'CAD', shippingTotal: 1000, shippingTotalCAD: 1000,
    shippingAppliedAt: null, totalDiscrepancyCAD: 0, hstPaidCAD: 2470,
    lines: [{ skuCode: 'ACC-CABL-NEXOM-USBC1M', supplierSku: 'NX-C1', qty: 50, unitCostOriginal: 380, unitCostCAD: 380, shippingOverrideCurrency: null, shippingOverrideAmount: null, shippingOverrideAmountCAD: null, shippingAllocatedCAD: 1000, landedCostCAD: 400, unitsCorrected: null, discrepancyCAD: null }],
  })
  const ledger: [string, number, number, string, string, number][] = [
    ['mv-open-cable', 20, 500, 'opening', 'counted Nov 30', 31],
    ['mv-4471-cable', 50, 411, 'INV-4471', '', 5],
    ['mv-nx881-cable', 50, 400, 'NX-881', '', 2],
  ]
  for (const [id, qty, unitCost, ref, note, daysAgo] of ledger) {
    b.set(db.doc(`stockMovements/${id}`), {
      movementId: id, at: at(daysAgo, 10), type: 'receive', skuCode: 'ACC-CABL-NEXOM-USBC1M', itemId: '', qty, unitCost, ref,
      brand: 'mobisource', note,
    })
  }
  b.set(db.doc('bulkStock/ACC-CABL-NEXOM-USBC1M'), { lastReceivedAt: at(2, 10) }, { merge: true })
  // A legacy name-keyed mapping (from free-text receiving) and a supplierId-keyed one.
  b.set(db.doc('supplierSkuMap/ali-wholesale__nx-c1'), { supplier: 'Ali Wholesale', supplierSku: 'NX-C1', skuCode: 'ACC-CABL-NEXOM-USBC1M' })
  b.set(db.doc('supplierSkuMap/sid_nexom__nx-c1'), { supplierId: 'nexom', supplier: 'NEXOM Canada', supplierSku: 'NX-C1', skuCode: 'ACC-CABL-NEXOM-USBC1M' })

  b.set(db.doc('config/sales'), { staffDiscountLimitPct: 10, defaultUsdCadRate: 1.37, teardownLabourPerPhone: 0 })
  await b.commit()
  console.log('Screenshot seed written.')
}

main()
