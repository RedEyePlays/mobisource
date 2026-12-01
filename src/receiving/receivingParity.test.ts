import { describe, expect, it } from 'vitest'
import * as fe from './supplierSkuMapId'
import * as be from '../../functions/src/lib/supplierSkuMapId.js'
import * as feCurrency from './receiptCurrency'
import * as beCurrency from '../../functions/src/lib/receiptCurrency.js'

const CASES: [string, string, string][] = [
  ['s1', 'Ali Wholesale', 'AW-55'],
  ['aB3xYz', 'Acme Parts Inc.', 'AC/1234'],
  ['nexom', '  NEXOM  ', ' nx c1 '],
  ['x', '***', 'P-1'],
]

describe('frontend copies match functions/', () => {
  it('computes the same mapping IDs and lookup order', () => {
    for (const [id, name, sku] of CASES) {
      expect(fe.supplierSkuMapLookupIds(id, name, sku)).toEqual(be.supplierSkuMapLookupIds(id, name, sku))
      expect(fe.supplierSkuMapIdForSupplier(id, sku)).toBe(be.supplierSkuMapIdForSupplier(id, sku))
    }
    expect(() => fe.supplierSkuMapIdForSupplier('a/b', 'X')).toThrow()
    expect(() => be.supplierSkuMapIdForSupplier('a/b', 'X')).toThrow()
  })

  it('reads a receipt line the same way, legacy fallback included', () => {
    const receipts = [{}, { currency: 'CAD' as const }, { currency: 'USD' as const }]
    const lines = [{ unitCostUSD: 5000 }, { unitCostOriginal: 420 }, { unitCostOriginal: 300, unitCostUSD: 999 }]
    for (const r of receipts) {
      expect(feCurrency.receiptCurrency(r)).toBe(beCurrency.receiptCurrency(r))
      for (const l of lines) {
        expect(feCurrency.receiptLineOriginalCost(r, l as never)).toEqual(beCurrency.receiptLineOriginalCost(r, l))
      }
    }
  })
})
