import { describe, expect, it } from 'vitest'
import { isValidSkuNumber, MAX_SKU_NUMBER } from './skuIdentifiers'

describe('isValidSkuNumber', () => {
  it('accepts a number within 7 digits', () => {
    expect(isValidSkuNumber(10042)).toBe(true)
    expect(isValidSkuNumber(MAX_SKU_NUMBER)).toBe(true)
  })

  it('rejects a number over 7 digits, zero, negative, or non-integer', () => {
    expect(isValidSkuNumber(MAX_SKU_NUMBER + 1)).toBe(false)
    expect(isValidSkuNumber(0)).toBe(false)
    expect(isValidSkuNumber(-1)).toBe(false)
    expect(isValidSkuNumber(10042.5)).toBe(false)
  })
})
