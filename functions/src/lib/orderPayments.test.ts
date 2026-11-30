import { describe, expect, it } from 'vitest'
import { orderPayments } from './orderPayments.js'
import { cents } from './types.js'

describe('orderPayments', () => {
  it('returns payments[] directly when present', () => {
    const result = orderPayments({
      payments: [
        { method: 'cash', amount: cents(6000) },
        { method: 'card', amount: cents(4000) },
      ],
      paymentMethod: null,
      total: cents(10000),
    })
    expect(result).toEqual([
      { method: 'cash', amount: 6000 },
      { method: 'card', amount: 4000 },
    ])
  })

  it('falls back to one payment of the full total for a legacy single-method order', () => {
    const result = orderPayments({ payments: undefined, paymentMethod: 'cash', total: cents(5000) })
    expect(result).toEqual([{ method: 'cash', amount: 5000 }])
  })

  it('falls back to an empty payments array for an on-account order (no payments, no paymentMethod)', () => {
    const result = orderPayments({ payments: [], paymentMethod: null, total: cents(5000) })
    expect(result).toEqual([])
  })

  it('treats a missing payments field the same as an empty one', () => {
    const result = orderPayments({ paymentMethod: null, total: cents(5000) })
    expect(result).toEqual([])
  })

  it('prefers payments[] over paymentMethod when both happen to be present', () => {
    const result = orderPayments({
      payments: [{ method: 'card', amount: cents(5000) }],
      paymentMethod: 'cash',
      total: cents(5000),
    })
    expect(result).toEqual([{ method: 'card', amount: 5000 }])
  })

  it('handles a zero total on-account order', () => {
    const result = orderPayments({ payments: [], paymentMethod: null, total: cents(0) })
    expect(result).toEqual([])
  })
})
