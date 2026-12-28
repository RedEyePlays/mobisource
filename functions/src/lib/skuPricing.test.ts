import { describe, expect, it } from 'vitest'
import { unpricedListPrices } from './skuPricing.js'

const full = { listPriceRetail: 4500, listPriceTier1: 4000, listPriceTier2: 3800, listPriceTier3: 3500 }

describe('unpricedListPrices', () => {
  it('is empty when all four list prices are above zero', () => {
    expect(unpricedListPrices(full)).toEqual([])
    expect(unpricedListPrices({ listPriceRetail: 1, listPriceTier1: 1, listPriceTier2: 1, listPriceTier3: 1 })).toEqual([])
  })

  it('names every price that is zero', () => {
    expect(unpricedListPrices({ ...full, listPriceTier1: 0, listPriceTier3: 0 })).toEqual(['listPriceTier1', 'listPriceTier3'])
  })

  it('treats retail-only pricing as unpriced — $0 tiers are free wholesale sales', () => {
    expect(unpricedListPrices({ listPriceRetail: 2250, listPriceTier1: 0, listPriceTier2: 0, listPriceTier3: 0 })).toEqual([
      'listPriceTier1',
      'listPriceTier2',
      'listPriceTier3',
    ])
  })

  it('names missing, negative, fractional and non-number prices too', () => {
    expect(unpricedListPrices({})).toEqual(['listPriceRetail', 'listPriceTier1', 'listPriceTier2', 'listPriceTier3'])
    expect(
      unpricedListPrices({ listPriceRetail: -1, listPriceTier1: 12.5, listPriceTier2: '3800', listPriceTier3: null }),
    ).toEqual(['listPriceRetail', 'listPriceTier1', 'listPriceTier2', 'listPriceTier3'])
  })
})
