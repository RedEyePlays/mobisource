import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { receiveBulkShipment } from '../src/lib/receiveBulkShipment.js'
import { supplierSkuMapId, supplierSkuMapIdForSupplier } from '../src/lib/supplierSkuMapId.js'

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('FIRESTORE_EMULATOR_HOST is not set — run this via `npm run test:integration`.')
}

let db: Firestore

beforeAll(() => {
  const app = initializeApp({ projectId: 'demo-mobisource' })
  db = getFirestore(app)
})

beforeEach(async () => {
  await seedSupplier('acme', 'Acme Parts')
  await seedSupplier('domestic', 'Domestic Supplier')
  await seedSupplier('nexom', 'NEXOM Direct')
})

afterEach(async () => {
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST!.split(':')
  await fetch(
    `http://${host}:${port}/emulator/v1/projects/demo-mobisource/databases/(default)/documents`,
    { method: 'DELETE' },
  )
})

const MODEL = 'IP14P'
const SCRN_AFT = 'MS-SCRN-IP14P-N-AFT'
const BATT_AFT = 'MS-BATT-IP14P-N-AFT'

async function seedSupplier(supplierId: string, name: string, active = true) {
  await db.collection('suppliers').doc(supplierId).set({
    supplierId, name, country: 'CN', contact: {}, notes: '', active,
  })
}

async function seedSku(skuCode: string, overrides: Record<string, unknown> = {}) {
  await db.collection('skus').doc(skuCode).set({
    skuCode, partType: 'SCRN', model: MODEL, grade: 'N', source: 'AFT',
    trackingMode: 'bulk', expectedResale: 9000, listPriceRetail: 12000,
    listPriceTier1: 11000, listPriceTier2: 10500, listPriceTier3: 9500, active: true,
    ...overrides,
  })
}

async function countDocs(collection: string) {
  const snap = await db.collection(collection).get()
  return snap.size
}

describe('receiveBulkShipment', () => {
  it('receives a shipment with shipping included, computing landed cost and a weighted-average bulkStock', async () => {
    await seedSku(SCRN_AFT)
    await seedSku(BATT_AFT, { partType: 'BATT' })

    const result = await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1001',
      fxRate: 1.35,
      shipping: { currency: 'USD', total: 10000 }, // $100.00 USD shipping
      lines: [
        { supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 5000 }, // $50.00/unit
        { supplierSku: 'AC-BATT-1', skuCode: BATT_AFT, qty: 5, unitCostOriginal: 2000 }, // $20.00/unit
      ],
    })

    const receipt = (await db.collection('bulkReceipts').doc(result.receiptId).get()).data()!
    expect(receipt.shippingStatus).toBe('included')
    expect(receipt.shippingCurrency).toBe('USD')
    expect(receipt.shippingTotal).toBe(10000)
    expect(receipt.shippingTotalCAD).toBe(13500) // 10000 * 1.35
    expect(receipt.hstPaidCAD).toBe(0) // defaults to 0 when not supplied

    // Shipping splits evenly per unit across all 15 units: 13500/15 = 900/unit.
    const scrnLine = receipt.lines.find((l: { skuCode: string }) => l.skuCode === SCRN_AFT)
    const battLine = receipt.lines.find((l: { skuCode: string }) => l.skuCode === BATT_AFT)
    expect(scrnLine.unitCostCAD).toBe(6750) // 5000 * 1.35
    expect(scrnLine.shippingAllocatedCAD).toBe(9000) // 900 * 10
    expect(scrnLine.landedCostCAD).toBe(7650) // 6750 + 900
    expect(battLine.unitCostCAD).toBe(2700) // 2000 * 1.35
    expect(battLine.shippingAllocatedCAD).toBe(4500) // 900 * 5
    expect(battLine.landedCostCAD).toBe(3600) // 2700 + 900

    const scrnStock = (await db.collection('bulkStock').doc(SCRN_AFT).get()).data()!
    expect(scrnStock.qtyOnHand).toBe(10)
    const scrnStockCosts = (await db.collection('bulkStockCosts').doc(SCRN_AFT).get()).data()!
    expect(scrnStockCosts.avgLandedCost).toBe(7650)

    const movements = (await db.collection('stockMovements').where('ref', '==', result.receiptId).get()).docs.map(
      (d) => d.data(),
    )
    expect(movements).toHaveLength(2)
    const scrnMovement = movements.find((m) => m.skuCode === SCRN_AFT)!
    expect(scrnMovement).toMatchObject({ type: 'receive', qty: 10, unitCost: 7650, itemId: '' })
  })

  it('blends into existing bulkStock with a qty-weighted average', async () => {
    await seedSku(SCRN_AFT)
    await db.collection('bulkStock').doc(SCRN_AFT).set({
      skuCode: SCRN_AFT, qtyOnHand: 10, lastReceivedAt: new Date('2026-08-01'), reorderPoint: 5,
    })
    await db.collection('bulkStockCosts').doc(SCRN_AFT).set({ avgLandedCost: 6000 })

    await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1002',
      fxRate: 1.0,
      shipping: null,
      lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 8000 }],
    })

    // (10*6000 + 10*8000) / 20 = 7000
    const stock = (await db.collection('bulkStock').doc(SCRN_AFT).get()).data()!
    expect(stock.qtyOnHand).toBe(20)
    const stockCosts = (await db.collection('bulkStockCosts').doc(SCRN_AFT).get()).data()!
    expect(stockCosts.avgLandedCost).toBe(7000)
    // reorderPoint carries over from the existing doc, receiving never touches it.
    expect(stock.reorderPoint).toBe(5)
  })

  it('posts at unitCost only, with shippingStatus pending, when shipping is not yet known', async () => {
    await seedSku(SCRN_AFT)

    const result = await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1003',
      fxRate: 1.4,
      shipping: null,
      lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 4, unitCostOriginal: 5000 }],
    })

    const receipt = (await db.collection('bulkReceipts').doc(result.receiptId).get()).data()!
    expect(receipt.shippingStatus).toBe('pending')
    expect(receipt.shippingTotal).toBeNull()
    expect(receipt.lines[0].shippingAllocatedCAD).toBe(0)
    expect(receipt.lines[0].landedCostCAD).toBe(7000) // 5000 * 1.4, no shipping yet

    const stockCosts = (await db.collection('bulkStockCosts').doc(SCRN_AFT).get()).data()!
    expect(stockCosts.avgLandedCost).toBe(7000)
  })

  it('gives an oversized line its flat per-unit shipping override, spreading the rest across other lines', async () => {
    await seedSku(SCRN_AFT)
    await seedSku(BATT_AFT, { partType: 'BATT' })

    const result = await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1004',
      fxRate: 1.0,
      shipping: { currency: 'CAD', total: 2000 },
      lines: [
        { supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 5000 },
        {
          supplierSku: 'AC-BATT-1',
          skuCode: BATT_AFT,
          qty: 2,
          unitCostOriginal: 2000,
          shippingOverride: { currency: 'CAD', amount: 500 }, // oversized: $5.00/unit flat
        },
      ],
    })

    const receipt = (await db.collection('bulkReceipts').doc(result.receiptId).get()).data()!
    const battLine = receipt.lines.find((l: { skuCode: string }) => l.skuCode === BATT_AFT)
    const scrnLine = receipt.lines.find((l: { skuCode: string }) => l.skuCode === SCRN_AFT)
    expect(battLine.shippingAllocatedCAD).toBe(1000) // 500 * 2
    // Remaining 2000-1000=1000 across SCRN's 10 units = 100/unit.
    expect(scrnLine.shippingAllocatedCAD).toBe(1000)
    expect(scrnLine.landedCostCAD).toBe(5100)
  })

  it('auto-resolves a known supplierSku and upserts new supplierSkuMap entries', async () => {
    await seedSku(SCRN_AFT)

    await receiveBulkShipment(db, {
      supplierId: 'acme',
      currency: 'USD',
      invoiceRef: 'INV-1005',
      fxRate: 1.0,
      shipping: null,
      lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 5000 }],
    })

    const mapId = supplierSkuMapIdForSupplier('acme', 'AC-SCRN-1')
    const mapping = (await db.collection('supplierSkuMap').doc(mapId).get()).data()!
    expect(mapping).toEqual({ supplierId: 'acme', supplier: 'Acme Parts', supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT })
    // Nothing is written under the legacy name key any more.
    expect((await db.collection('supplierSkuMap').doc(supplierSkuMapId('Acme Parts', 'AC-SCRN-1')).get()).exists).toBe(false)
  })

  it('rejects a skuCode that does not exist, with no writes', async () => {
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        currency: 'USD',
        invoiceRef: 'INV-1006',
        fxRate: 1.0,
        shipping: null,
        lines: [{ supplierSku: 'AC-X', skuCode: 'MS-NOPE-IP14P-N-AFT', qty: 1, unitCostOriginal: 1000 }],
      }),
    ).rejects.toThrow(/not found/)

    expect(await countDocs('bulkReceipts')).toBe(0)
    expect(await countDocs('bulkStock')).toBe(0)
    expect(await countDocs('stockMovements')).toBe(0)
  })

  it('rejects a skuCode that exists but is deactivated', async () => {
    await seedSku(SCRN_AFT, { active: false })

    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        currency: 'USD',
        invoiceRef: 'INV-1007',
        fxRate: 1.0,
        shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 1000 }],
      }),
    ).rejects.toThrow(/not an active SKU/)
  })

  it('rejects duplicate skuCodes within one receipt', async () => {
    await seedSku(SCRN_AFT)

    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        currency: 'USD',
        invoiceRef: 'INV-1008',
        fxRate: 1.0,
        shipping: null,
        lines: [
          { supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 1000 },
          { supplierSku: 'AC-SCRN-2', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 1000 },
        ],
      }),
    ).rejects.toThrow(/Duplicate skuCode/)
  })

  it('records hstPaidCAD on the receipt when supplied', async () => {
    await seedSku(SCRN_AFT)

    const result = await receiveBulkShipment(db, {
      supplierId: 'domestic',
      currency: 'USD',
      invoiceRef: 'INV-1009',
      fxRate: 1.0,
      shipping: null,
      lines: [{ supplierSku: 'DS-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 5000 }],
      hstPaidCAD: 6500,
    })

    const receipt = (await db.collection('bulkReceipts').doc(result.receiptId).get()).data()!
    expect(receipt.hstPaidCAD).toBe(6500)
  })

  it('rejects a negative hstPaidCAD', async () => {
    await seedSku(SCRN_AFT)

    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        currency: 'USD',
        invoiceRef: 'INV-1010',
        fxRate: 1.0,
        shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 1000 }],
        hstPaidCAD: -1,
      }),
    ).rejects.toThrow(/hstPaidCAD/)
  })

  it('receives an accessory SKU exactly like an aftermarket part — bulkStock and the ledger update identically', async () => {
    const CABLE = 'MS-ACC-CABL-NEXOM-USBC1M'
    await db.collection('skus').doc(CABLE).set({
      skuCode: CABLE,
      kind: 'accessory',
      skuNumber: 10001,
      brand: 'NEXOM',
      displayName: 'USB-C cable, 1m',
      category: 'CABL',
      variant: 'USBC1M',
      barcode: null,
      trackingMode: 'bulk',
      listPriceRetail: 1500,
      listPriceTier1: 1400,
      listPriceTier2: 1300,
      listPriceTier3: 1200,
      active: true,
      quickAdd: false,
    })

    const result = await receiveBulkShipment(db, {
      supplierId: 'nexom',
      currency: 'USD',
      invoiceRef: 'INV-2001',
      fxRate: 1.35,
      shipping: null,
      lines: [{ supplierSku: 'NX-CABL-1', skuCode: CABLE, qty: 50, unitCostOriginal: 300 }], // $3.00 USD/unit
    })

    const receipt = (await db.collection('bulkReceipts').doc(result.receiptId).get()).data()!
    const line = receipt.lines.find((l: { skuCode: string }) => l.skuCode === CABLE)
    expect(line.unitCostCAD).toBe(405) // 300 * 1.35
    expect(line.landedCostCAD).toBe(405) // no shipping to allocate

    const stock = (await db.collection('bulkStock').doc(CABLE).get()).data()!
    expect(stock.qtyOnHand).toBe(50)
    const stockCosts = (await db.collection('bulkStockCosts').doc(CABLE).get()).data()!
    expect(stockCosts.avgLandedCost).toBe(405)

    const movements = (await db.collection('stockMovements').where('skuCode', '==', CABLE).get()).docs.map((d) =>
      d.data(),
    )
    expect(movements).toHaveLength(1)
    expect(movements[0]).toMatchObject({ type: 'receive', qty: 50, unitCost: 405 })
  })
})

describe('receiveBulkShipment — invoice currency', () => {
  it('stores a CAD receipt as entered, with no fxRate', async () => {
    await seedSku(SCRN_AFT)

    const { receiptId } = await receiveBulkShipment(db, {
      supplierId: 'domestic',
      invoiceRef: 'NX-CAD-1',
      currency: 'CAD',
      shipping: { currency: 'CAD', total: 1000 },
      lines: [{ supplierSku: 'DS-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 4200 }],
    })

    const receipt = (await db.collection('bulkReceipts').doc(receiptId).get()).data()!
    expect(receipt.currency).toBe('CAD')
    expect(receipt.fxRate).toBeNull()
    expect(receipt.supplierId).toBe('domestic')
    expect(receipt.supplier).toBe('Domestic Supplier')
    expect(receipt.shippingTotalCAD).toBe(1000)
    expect(receipt.lines[0].unitCostOriginal).toBe(4200)
    expect(receipt.lines[0].unitCostCAD).toBe(4200) // as entered
    expect(receipt.lines[0]).not.toHaveProperty('unitCostUSD')
    expect(receipt.lines[0].landedCostCAD).toBe(4300) // 4200 + 1000/10

    expect((await db.collection('bulkStockCosts').doc(SCRN_AFT).get()).data()!.avgLandedCost).toBe(4300)
    const movements = (await db.collection('stockMovements').where('ref', '==', receiptId).get()).docs
    expect(movements.map((d) => d.data())).toMatchObject([{ type: 'receive', qty: 10, unitCost: 4300 }])
  })

  it('ignores a rate sent with an all-CAD receipt — the receipt stores none', async () => {
    await seedSku(SCRN_AFT)
    const { receiptId } = await receiveBulkShipment(db, {
      supplierId: 'domestic',
      invoiceRef: 'NX-CAD-2',
      currency: 'CAD',
      fxRate: 1.37,
      shipping: null,
      lines: [{ supplierSku: 'DS-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 4200 }],
    })
    const receipt = (await db.collection('bulkReceipts').doc(receiptId).get()).data()!
    expect(receipt.fxRate).toBeNull()
    expect(receipt.lines[0].unitCostCAD).toBe(4200)
  })

  it('converts only the USD shipping on a CAD invoice, and requires a rate for it', async () => {
    await seedSku(SCRN_AFT)
    const base = {
      supplierId: 'domestic',
      invoiceRef: 'NX-CAD-3',
      currency: 'CAD',
      shipping: { currency: 'USD', total: 1000 },
      lines: [{ supplierSku: 'DS-SCRN-1', skuCode: SCRN_AFT, qty: 10, unitCostOriginal: 4200 }],
    }
    await expect(receiveBulkShipment(db, base)).rejects.toThrow(/shipping in USD/)
    expect(await countDocs('bulkReceipts')).toBe(0)

    const { receiptId } = await receiveBulkShipment(db, { ...base, fxRate: 1.4 })
    const receipt = (await db.collection('bulkReceipts').doc(receiptId).get()).data()!
    expect(receipt.fxRate).toBe(1.4)
    expect(receipt.shippingTotalCAD).toBe(1400)
    expect(receipt.lines[0].unitCostCAD).toBe(4200) // the CAD line cost is never converted
    expect(receipt.lines[0].landedCostCAD).toBe(4340)
  })

  it('requires a rate for a USD invoice, as before', async () => {
    await seedSku(SCRN_AFT)
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        invoiceRef: 'INV-USD-NORATE',
        currency: 'USD',
        shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 1000 }],
      }),
    ).rejects.toThrow(/fxRate must be a positive number for a USD invoice/)
  })

  it('rejects a missing currency and the old unitCostUSD line shape', async () => {
    await seedSku(SCRN_AFT)
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        invoiceRef: 'INV-OLD',
        fxRate: 1.35,
        shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostUSD: 1000 }],
      } as Record<string, unknown>),
    ).rejects.toThrow(/currency must be one of/)
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        invoiceRef: 'INV-OLD',
        currency: 'USD',
        fxRate: 1.35,
        shipping: null,
        lines: [{ supplierSku: 'AC-SCRN-1', skuCode: SCRN_AFT, qty: 1, unitCostUSD: 1000 }],
      } as Record<string, unknown>),
    ).rejects.toThrow(/unitCostOriginal/)
  })
})

describe('receiveBulkShipment — supplier from the list', () => {
  it('rejects a free-text supplier with no supplierId', async () => {
    await seedSku(SCRN_AFT)
    await expect(
      receiveBulkShipment(db, {
        supplier: 'Ali',
        invoiceRef: 'X',
        currency: 'CAD',
        shipping: null,
        lines: [{ supplierSku: 'A-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 100 }],
      } as Record<string, unknown>),
    ).rejects.toThrow(/supplierId is required/)
  })

  it('rejects an unknown or inactive supplier, with no writes', async () => {
    await seedSku(SCRN_AFT)
    await seedSupplier('gone', 'Gone Parts', false)
    const input = (supplierId: string) => ({
      supplierId,
      invoiceRef: 'X',
      currency: 'CAD',
      shipping: null,
      lines: [{ supplierSku: 'A-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 100 }],
    })
    await expect(receiveBulkShipment(db, input('nope'))).rejects.toThrow(/Supplier not found/)
    await expect(receiveBulkShipment(db, input('gone'))).rejects.toThrow(/not an active supplier/)
    expect(await countDocs('bulkReceipts')).toBe(0)
    expect(await countDocs('bulkStock')).toBe(0)
  })

  it('rejects a SKU tracked per unit — bulk receiving only adds to bulkStock', async () => {
    await seedSku(SCRN_AFT, { trackingMode: 'serialized' })
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        invoiceRef: 'X',
        currency: 'CAD',
        shipping: null,
        lines: [{ supplierSku: 'A-1', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 100 }],
      }),
    ).rejects.toThrow(/tracked per unit/)
    expect(await countDocs('bulkStock')).toBe(0)
  })
})

describe('receiveBulkShipment — supplier part numbers', () => {
  const legacyId = () => supplierSkuMapId('Ali Wholesale', 'AW-55')
  const currentId = () => supplierSkuMapIdForSupplier('ali', 'AW-55')

  it('resolves a legacy text-keyed mapping on the first receipt from that supplier, and re-keys it', async () => {
    await seedSku(SCRN_AFT)
    await seedSupplier('ali', 'Ali Wholesale')
    // Written by the old free-text receiving, before receipts had a supplierId.
    await db.collection('supplierSkuMap').doc(legacyId()).set({ supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: SCRN_AFT })

    const { receiptId } = await receiveBulkShipment(db, {
      supplierId: 'ali',
      invoiceRef: 'AW-1',
      currency: 'USD',
      fxRate: 1.37,
      shipping: null,
      lines: [{ supplierSku: 'AW-55', qty: 3, unitCostOriginal: 2000 }], // no skuCode: resolve it
    })

    const receipt = (await db.collection('bulkReceipts').doc(receiptId).get()).data()!
    expect(receipt.lines[0].skuCode).toBe(SCRN_AFT)
    expect((await db.collection('bulkStock').doc(SCRN_AFT).get()).data()!.qtyOnHand).toBe(3)
    // Re-keyed in the same transaction…
    expect((await db.collection('supplierSkuMap').doc(currentId()).get()).data()).toEqual({
      supplierId: 'ali', supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: SCRN_AFT,
    })
    // …and the legacy mapping is never lost.
    expect((await db.collection('supplierSkuMap').doc(legacyId()).get()).data()).toEqual({
      supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: SCRN_AFT,
    })
  })

  it('prefers the supplierId key over a legacy key that disagrees', async () => {
    await seedSku(SCRN_AFT)
    await seedSku(BATT_AFT, { partType: 'BATT' })
    await seedSupplier('ali', 'Ali Wholesale')
    await db.collection('supplierSkuMap').doc(legacyId()).set({ supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: BATT_AFT })
    await db.collection('supplierSkuMap').doc(currentId()).set({ supplierId: 'ali', supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: SCRN_AFT })

    const { receiptId } = await receiveBulkShipment(db, {
      supplierId: 'ali',
      invoiceRef: 'AW-2',
      currency: 'CAD',
      shipping: null,
      lines: [{ supplierSku: 'AW-55', qty: 1, unitCostOriginal: 2000 }],
    })
    expect((await db.collection('bulkReceipts').doc(receiptId).get()).data()!.lines[0].skuCode).toBe(SCRN_AFT)
  })

  it("works for a new supplier: the first receipt's mapping resolves the next one", async () => {
    await seedSku(SCRN_AFT)
    await seedSupplier('fresh', 'Fresh Parts Co')
    await receiveBulkShipment(db, {
      supplierId: 'fresh',
      invoiceRef: 'F-1',
      currency: 'CAD',
      shipping: null,
      lines: [{ supplierSku: 'FP-9', skuCode: SCRN_AFT, qty: 2, unitCostOriginal: 1000 }],
    })
    const { receiptId } = await receiveBulkShipment(db, {
      supplierId: 'fresh',
      invoiceRef: 'F-2',
      currency: 'CAD',
      shipping: null,
      lines: [{ supplierSku: 'FP-9', qty: 2, unitCostOriginal: 1000 }],
    })
    expect((await db.collection('bulkReceipts').doc(receiptId).get()).data()!.lines[0].skuCode).toBe(SCRN_AFT)
    expect((await db.collection('bulkStock').doc(SCRN_AFT).get()).data()!.qtyOnHand).toBe(4)
  })

  it('refuses an unmapped part number with no skuCode, writing nothing', async () => {
    await seedSku(SCRN_AFT)
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'acme',
        invoiceRef: 'X',
        currency: 'CAD',
        shipping: null,
        lines: [{ supplierSku: 'NEVER-SEEN', qty: 1, unitCostOriginal: 100 }],
      }),
    ).rejects.toThrow(/No SKU is mapped to Acme Parts part number NEVER-SEEN/)
    expect(await countDocs('bulkReceipts')).toBe(0)
    expect(await countDocs('supplierSkuMap')).toBe(0)
  })

  it('rejects two lines resolving to the same SKU', async () => {
    await seedSku(SCRN_AFT)
    await seedSupplier('ali', 'Ali Wholesale')
    await db.collection('supplierSkuMap').doc(legacyId()).set({ supplier: 'Ali Wholesale', supplierSku: 'AW-55', skuCode: SCRN_AFT })
    await expect(
      receiveBulkShipment(db, {
        supplierId: 'ali',
        invoiceRef: 'X',
        currency: 'CAD',
        shipping: null,
        lines: [
          { supplierSku: 'AW-55', qty: 1, unitCostOriginal: 100 },
          { supplierSku: 'AW-56', skuCode: SCRN_AFT, qty: 1, unitCostOriginal: 100 },
        ],
      }),
    ).rejects.toThrow(/Duplicate skuCode/)
  })
})
