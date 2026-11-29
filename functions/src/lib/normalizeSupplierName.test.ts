import { describe, expect, it } from 'vitest'
import { normalizeSupplierName } from './normalizeSupplierName.js'

describe('normalizeSupplierName', () => {
  it('lowercases', () => {
    expect(normalizeSupplierName('Ali Wholesale')).toBe('ali wholesale')
  })

  it('trims leading/trailing whitespace', () => {
    expect(normalizeSupplierName('  Ali Wholesale  ')).toBe('ali wholesale')
  })

  it('collapses internal extra whitespace', () => {
    expect(normalizeSupplierName('Ali   Wholesale')).toBe('ali wholesale')
  })

  it('treats case and spacing variants as the same key', () => {
    const a = normalizeSupplierName('Ali Wholesale')
    const b = normalizeSupplierName('ali wholesale')
    const c = normalizeSupplierName('  ALI   WHOLESALE ')
    expect(a).toBe(b)
    expect(b).toBe(c)
  })

  it('leaves genuinely different names distinct', () => {
    expect(normalizeSupplierName('Ali Wholesale')).not.toBe(normalizeSupplierName('Bob Wholesale'))
  })
})
