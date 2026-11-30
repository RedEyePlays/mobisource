import { describe, expect, it } from 'vitest'
import type { BuyerFieldsInput } from './validateBuyer.js'
import { validateBuyerFields } from './validateBuyer.js'

function baseBuyer(overrides: Partial<BuyerFieldsInput> = {}): BuyerFieldsInput {
  return {
    name: 'Acme Repair',
    type: 'repairShop',
    tier: 'preferred',
    terms: 'net15',
    ...overrides,
  }
}

describe('validateBuyerFields — create (requireAll)', () => {
  it('accepts a valid buyer', () => {
    expect(() => validateBuyerFields(baseBuyer(), { requireAll: true })).not.toThrow()
  })

  it('accepts an optional contact object', () => {
    expect(() =>
      validateBuyerFields(baseBuyer({ contact: { email: 'a@b.com' } }), { requireAll: true }),
    ).not.toThrow()
  })

  it('throws on a blank name', () => {
    expect(() => validateBuyerFields(baseBuyer({ name: '  ' }), { requireAll: true })).toThrow()
  })

  it('throws on an invalid type', () => {
    expect(() => validateBuyerFields(baseBuyer({ type: 'friend' }), { requireAll: true })).toThrow()
  })

  it('throws on an invalid tier', () => {
    expect(() => validateBuyerFields(baseBuyer({ tier: 'gold' }), { requireAll: true })).toThrow()
  })

  it('throws on invalid terms', () => {
    expect(() => validateBuyerFields(baseBuyer({ terms: 'net30' }), { requireAll: true })).toThrow()
  })

  it('throws when contact is not a plain object', () => {
    expect(() => validateBuyerFields(baseBuyer({ contact: 'nope' }), { requireAll: true })).toThrow()
    expect(() => validateBuyerFields(baseBuyer({ contact: [] }), { requireAll: true })).toThrow()
  })

  it('does not require taxStatus even with requireAll — it defaults to taxable', () => {
    expect(() => validateBuyerFields(baseBuyer(), { requireAll: true })).not.toThrow()
  })

  it('accepts an explicit valid taxStatus', () => {
    expect(() => validateBuyerFields(baseBuyer({ taxStatus: 'exempt' }), { requireAll: true })).not.toThrow()
    expect(() => validateBuyerFields(baseBuyer({ taxStatus: 'zeroRated' }), { requireAll: true })).not.toThrow()
  })

  it('throws on an invalid taxStatus', () => {
    expect(() => validateBuyerFields(baseBuyer({ taxStatus: 'discounted' }), { requireAll: true })).toThrow()
  })

  it('does not require country even with requireAll — it defaults to CA', () => {
    expect(() => validateBuyerFields(baseBuyer(), { requireAll: true })).not.toThrow()
  })

  it('accepts a valid ISO country code', () => {
    expect(() => validateBuyerFields(baseBuyer({ country: 'HK' }), { requireAll: true })).not.toThrow()
    expect(() => validateBuyerFields(baseBuyer({ country: 'US' }), { requireAll: true })).not.toThrow()
  })

  it('rejects an invalid country code', () => {
    expect(() => validateBuyerFields(baseBuyer({ country: 'ZZ' }), { requireAll: true })).toThrow(/country/)
    expect(() => validateBuyerFields(baseBuyer({ country: 'usa' }), { requireAll: true })).toThrow(/country/)
    expect(() => validateBuyerFields(baseBuyer({ country: 123 }), { requireAll: true })).toThrow(/country/)
  })
})

describe('validateBuyerFields — partial update', () => {
  it('accepts updating just the tier', () => {
    expect(() => validateBuyerFields({ tier: 'partner' })).not.toThrow()
  })

  it('throws on an invalid value for a field that is present', () => {
    expect(() => validateBuyerFields({ tier: 'platinum' })).toThrow()
  })

  it('ignores fields that are absent entirely', () => {
    expect(() => validateBuyerFields({})).not.toThrow()
  })
})
