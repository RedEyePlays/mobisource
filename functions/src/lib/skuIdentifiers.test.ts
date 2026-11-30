import { describe, expect, it } from 'vitest'
import { isValidBarcode, isValidSkuNumber, MAX_SKU_NUMBER } from './skuIdentifiers.js'

describe('isValidSkuNumber', () => {
  it('accepts a number within 7 digits', () => {
    expect(isValidSkuNumber(10001)).toBe(true)
    expect(isValidSkuNumber(1)).toBe(true)
    expect(isValidSkuNumber(MAX_SKU_NUMBER)).toBe(true)
  })

  it('rejects a number over 7 digits', () => {
    expect(isValidSkuNumber(MAX_SKU_NUMBER + 1)).toBe(false)
    expect(isValidSkuNumber(10000000)).toBe(false)
  })

  it('rejects zero and negative numbers', () => {
    expect(isValidSkuNumber(0)).toBe(false)
    expect(isValidSkuNumber(-10001)).toBe(false)
  })

  it('rejects a non-integer or non-number', () => {
    expect(isValidSkuNumber(10001.5)).toBe(false)
    expect(isValidSkuNumber('10001')).toBe(false)
    expect(isValidSkuNumber(null)).toBe(false)
    expect(isValidSkuNumber(undefined)).toBe(false)
  })
})

describe('isValidBarcode', () => {
  it('accepts an 8+ digit numeric string', () => {
    expect(isValidBarcode('12345678')).toBe(true)
    expect(isValidBarcode('012345678905')).toBe(true) // a real 12-digit UPC
  })

  it('rejects fewer than 8 digits', () => {
    expect(isValidBarcode('1234567')).toBe(false)
  })

  it('rejects non-digit characters', () => {
    expect(isValidBarcode('1234567A')).toBe(false)
    expect(isValidBarcode('1234-5678')).toBe(false)
    expect(isValidBarcode(' 12345678')).toBe(false)
  })

  it('rejects a non-string', () => {
    expect(isValidBarcode(12345678)).toBe(false)
    expect(isValidBarcode(null)).toBe(false)
  })

  it('never accepts a value that would also pass as a SKU number — the two ranges never overlap', () => {
    // The longest possible SKU number (7 digits) can never also be a
    // valid barcode (needs 8+), and vice versa.
    expect(String(MAX_SKU_NUMBER).length).toBeLessThan(8)
    expect(isValidBarcode(String(MAX_SKU_NUMBER))).toBe(false)
  })
})
