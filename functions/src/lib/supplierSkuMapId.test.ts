import { describe, expect, it } from 'vitest'
import { supplierSkuMapId, supplierSkuMapIdForSupplier, supplierSkuMapLookupIds } from './supplierSkuMapId.js'

describe('supplierSkuMapId', () => {
  it('is deterministic for the same supplier and supplierSku', () => {
    expect(supplierSkuMapId('Acme Parts', 'AC-1234')).toBe(supplierSkuMapId('Acme Parts', 'AC-1234'))
  })

  it('slugifies to a Firestore-doc-ID-safe string', () => {
    expect(supplierSkuMapId('Acme Parts Inc.', 'AC/1234')).toBe('acme-parts-inc__ac-1234')
  })

  it('gives different suppliers with the same supplierSku different IDs', () => {
    expect(supplierSkuMapId('Acme', 'X1')).not.toBe(supplierSkuMapId('Globex', 'X1'))
  })

  it('is case- and whitespace-insensitive', () => {
    expect(supplierSkuMapId('  Acme  ', 'x1')).toBe(supplierSkuMapId('ACME', 'X1'))
  })

  it('throws when supplier has no alphanumeric content', () => {
    expect(() => supplierSkuMapId('///', 'X1')).toThrow()
  })

  it('throws when supplierSku has no alphanumeric content', () => {
    expect(() => supplierSkuMapId('Acme', '---')).toThrow()
  })
})

describe('supplierSkuMapIdForSupplier', () => {
  it('keys by supplierId, keeping its case, with a namespace no legacy key can produce', () => {
    expect(supplierSkuMapIdForSupplier('aB3xYz', 'AC/1234')).toBe('sid_aB3xYz__ac-1234')
    expect(supplierSkuMapIdForSupplier('abc', 'X1')).not.toBe(supplierSkuMapIdForSupplier('ABC', 'X1'))
    // A legacy slug never contains '_', so 'sid_…' can't collide with one.
    expect(supplierSkuMapId('sid abc', 'x1')).toBe('sid-abc__x1')
  })

  it('rejects a supplierId that is not alphanumeric', () => {
    expect(() => supplierSkuMapIdForSupplier('a/b', 'X1')).toThrow(/supplierId/)
    expect(() => supplierSkuMapIdForSupplier('', 'X1')).toThrow(/supplierId/)
  })

  it('rejects a supplierSku with nothing to slug', () => {
    expect(() => supplierSkuMapIdForSupplier('abc', '---')).toThrow(/supplierSku/)
  })
})

describe('supplierSkuMapLookupIds', () => {
  it('looks up the supplierId key first, then the legacy key for the supplier name', () => {
    expect(supplierSkuMapLookupIds('s1', 'Ali Wholesale', 'AW-55')).toEqual({
      current: 'sid_s1__aw-55',
      legacy: 'ali-wholesale__aw-55',
    })
  })

  it('has no legacy key when the name has nothing to slug', () => {
    expect(supplierSkuMapLookupIds('s1', '***', 'AW-55').legacy).toBeNull()
  })
})
