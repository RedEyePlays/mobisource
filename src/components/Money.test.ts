import { describe, expect, it } from 'vitest'
import { formatMoney } from './Money'
import { cents } from '../types'

describe('formatMoney', () => {
  it('adds thousands separators', () => {
    expect(formatMoney(cents(141425))).toBe('$1,414.25')
    expect(formatMoney(cents(100000000))).toBe('$1,000,000.00')
  })

  it('formats zero as $0.00', () => {
    expect(formatMoney(cents(0))).toBe('$0.00')
  })

  it('formats a negative amount with a leading minus, not parentheses', () => {
    expect(formatMoney(cents(-500))).toBe('-$5.00')
    expect(formatMoney(cents(-141425))).toBe('-$1,414.25')
  })

  it('always shows exactly two decimal places', () => {
    expect(formatMoney(cents(100))).toBe('$1.00')
    expect(formatMoney(cents(5))).toBe('$0.05')
  })
})
