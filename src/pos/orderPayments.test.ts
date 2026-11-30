import { describe, expect, it } from 'vitest'
import { orderPayments } from './orderPayments'
import { cents } from '../types'

describe('orderPayments', () => {
  it('returns payments[] directly when present', () => {
    const result = orderPayments({
      payments: [{ method: 'cash', amount: cents(6000) }, { method: 'card', amount: cents(4000) }],
      paymentMethod: null,
      total: cents(10000),
    })
    expect(result).toEqual([{ method: 'cash', amount: 6000 }, { method: 'card', amount: 4000 }])
  })

  it('falls back to one payment of the full total for a legacy single-method order', () => {
    expect(orderPayments({ paymentMethod: 'cash', total: cents(5000) })).toEqual([{ method: 'cash', amount: 5000 }])
  })

  it('falls back to an empty payments array for an on-account order', () => {
    expect(orderPayments({ payments: [], paymentMethod: null, total: cents(5000) })).toEqual([])
    expect(orderPayments({ paymentMethod: null, total: cents(5000) })).toEqual([])
  })
})
