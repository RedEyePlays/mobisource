import { describe, expect, it } from 'vitest'
import { unnumberedSkuBannerText, unnumberedSkuCount } from './unnumberedSkus'

describe('unnumberedSkuCount', () => {
  it('counts SKUs with no skuNumber', () => {
    expect(unnumberedSkuCount([{ skuNumber: 10001 }, { skuNumber: null }, { skuNumber: undefined }])).toBe(2)
  })

  it('is zero when every SKU has a number, so the banner never shows', () => {
    expect(unnumberedSkuCount([{ skuNumber: 10001 }, { skuNumber: 10002 }])).toBe(0)
  })

  it('is zero for an empty catalog', () => {
    expect(unnumberedSkuCount([])).toBe(0)
  })
})

describe('unnumberedSkuBannerText', () => {
  it('uses singular phrasing for exactly one', () => {
    expect(unnumberedSkuBannerText(1)).toBe("1 SKU doesn't have a number yet.")
  })

  it('uses plural phrasing and the exact count for more than one', () => {
    expect(unnumberedSkuBannerText(7)).toBe("7 SKUs don't have a number yet.")
  })
})
