import { describe, expect, it } from 'vitest'
import { proportionalSplit } from './proportionalSplit.js'

function sum(shares: number[]) {
  return shares.reduce((a, b) => a + b, 0)
}

describe('proportionalSplit', () => {
  it('splits proportionally to the weights', () => {
    expect(proportionalSplit(300, [1, 2])).toEqual([100, 200])
  })

  it('gives the rounding remainder to the largest weight', () => {
    // 100 split 1:1:1 -> 33.33 each; floor gives 33+33+33=99, one short.
    const result = proportionalSplit(100, [1, 1, 1])
    expect(sum(result)).toBe(100)
    expect(result.filter((s) => s === 34)).toHaveLength(1)
  })

  it('returns all zeros when every weight is zero', () => {
    expect(proportionalSplit(500, [0, 0, 0])).toEqual([0, 0, 0])
  })

  it('handles a zero total', () => {
    expect(proportionalSplit(0, [1, 2, 3])).toEqual([0, 0, 0])
  })

  it('gives a single weight the whole total', () => {
    expect(proportionalSplit(12345, [1])).toEqual([12345])
  })
})
