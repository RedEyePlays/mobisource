import { describe, expect, it, vi } from 'vitest'
import { addTaxRate, updateBusinessConfig, updateSalesConfig } from './updateConfig.js'

function fakeDb(existingTax?: { rates: unknown[] }) {
  const sets: Record<string, unknown> = {}
  return {
    sets,
    collection: vi.fn((name: string) => ({
      doc: vi.fn((id: string) => ({
        set: vi.fn(async (data: unknown) => {
          sets[`${name}/${id}`] = data
        }),
      })),
    })),
    runTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        get: vi.fn(async () => ({
          exists: existingTax != null,
          data: () => existingTax,
        })),
        set: vi.fn((ref: { set: (d: unknown) => void }, data: unknown) => {
          sets['config/tax'] = data
        }),
      }
      return fn(tx)
    }),
  }
}

describe('updateBusinessConfig', () => {
  it('writes every required field, trimmed', async () => {
    const db = fakeDb()
    const result = await updateBusinessConfig(db as never, {
      legalName: '  MobiSource Inc.  ',
      address: '123 Main St',
      email: 'a@b.com',
      phone: '555-5555',
      hstNumber: '123456789RT0001',
    })
    expect(result.legalName).toBe('MobiSource Inc.')
    expect(db.sets['config/business']).toEqual(result)
  })

  it('includes logoUrl only when provided', async () => {
    const db = fakeDb()
    const withLogo = await updateBusinessConfig(db as never, {
      legalName: 'A',
      address: 'B',
      email: 'c@d.com',
      phone: 'E',
      hstNumber: 'F',
      logoUrl: 'https://example.com/logo.png',
    })
    expect(withLogo.logoUrl).toBe('https://example.com/logo.png')

    const withoutLogo = await updateBusinessConfig(db as never, {
      legalName: 'A',
      address: 'B',
      email: 'c@d.com',
      phone: 'E',
      hstNumber: 'F',
    })
    expect(withoutLogo).not.toHaveProperty('logoUrl')
  })

  it('rejects a missing required field', async () => {
    const db = fakeDb()
    await expect(
      updateBusinessConfig(db as never, { legalName: '', address: 'B', email: 'c@d.com', phone: 'E', hstNumber: 'F' }),
    ).rejects.toThrow(/legalName/)
  })
})

describe('addTaxRate', () => {
  it('appends a new rate to an empty history', async () => {
    const db = fakeDb(undefined)
    const tomorrow = new Date(Date.now() + 86400000).toISOString()
    const result = await addTaxRate(db as never, { effectiveFrom: tomorrow, rateBps: 1300 })
    expect(result.rates).toHaveLength(1)
    expect(result.rates[0].rateBps).toBe(1300)
  })

  it('appends to existing history without touching past entries', async () => {
    const past = { effectiveFrom: new Date('2010-01-01'), rateBps: 1200 }
    const db = fakeDb({ rates: [past] })
    const tomorrow = new Date(Date.now() + 86400000).toISOString()
    const result = await addTaxRate(db as never, { effectiveFrom: tomorrow, rateBps: 1300 })
    expect(result.rates).toHaveLength(2)
    expect(result.rates[0]).toBe(past)
  })

  it('rejects a past effectiveFrom', async () => {
    const db = fakeDb()
    await expect(addTaxRate(db as never, { effectiveFrom: '2020-01-01', rateBps: 1300 })).rejects.toThrow(
      /today or later/,
    )
  })

  it('accepts today', async () => {
    const db = fakeDb()
    const today = new Date().toISOString()
    const result = await addTaxRate(db as never, { effectiveFrom: today, rateBps: 1300 })
    expect(result.rates).toHaveLength(1)
  })

  it('rejects an invalid rateBps', async () => {
    const db = fakeDb()
    const tomorrow = new Date(Date.now() + 86400000).toISOString()
    await expect(addTaxRate(db as never, { effectiveFrom: tomorrow, rateBps: -1 })).rejects.toThrow(/rateBps/)
    await expect(addTaxRate(db as never, { effectiveFrom: tomorrow, rateBps: 10001 })).rejects.toThrow(/rateBps/)
    await expect(addTaxRate(db as never, { effectiveFrom: tomorrow, rateBps: 13.5 })).rejects.toThrow(/rateBps/)
  })

  it('rejects an invalid date', async () => {
    const db = fakeDb()
    await expect(addTaxRate(db as never, { effectiveFrom: 'not-a-date', rateBps: 1300 })).rejects.toThrow(
      /valid date/,
    )
  })
})

describe('updateSalesConfig', () => {
  it('defaults teardownLabourPerPhone to 0 and saves a given whole-cents value', async () => {
    const db = fakeDb()
    const result = await updateSalesConfig(db as never, { staffDiscountLimitPct: 10, teardownLabourPerPhone: 1000 })
    expect(result.teardownLabourPerPhone).toBe(1000)
    expect(db.sets['config/sales']).toEqual({ staffDiscountLimitPct: 10, defaultUsdCadRate: null, teardownLabourPerPhone: 1000 })
  })

  it('rejects a negative or fractional teardownLabourPerPhone', async () => {
    const db = fakeDb()
    await expect(
      updateSalesConfig(db as never, { staffDiscountLimitPct: 10, teardownLabourPerPhone: -1 }),
    ).rejects.toThrow(/teardownLabourPerPhone/)
    await expect(
      updateSalesConfig(db as never, { staffDiscountLimitPct: 10, teardownLabourPerPhone: 10.5 }),
    ).rejects.toThrow(/teardownLabourPerPhone/)
  })

  it('saves staffDiscountLimitPct with no USD rate', async () => {
    const db = fakeDb()
    const result = await updateSalesConfig(db as never, { staffDiscountLimitPct: 10 })
    expect(result).toEqual({ staffDiscountLimitPct: 10, defaultUsdCadRate: null, teardownLabourPerPhone: 0 })
  })

  it('saves both fields when a USD rate is given', async () => {
    const db = fakeDb()
    const result = await updateSalesConfig(db as never, { staffDiscountLimitPct: 15, defaultUsdCadRate: 1.37 })
    expect(result).toEqual({ staffDiscountLimitPct: 15, defaultUsdCadRate: 1.37, teardownLabourPerPhone: 0 })
  })

  it('rejects staffDiscountLimitPct outside 0-100', async () => {
    const db = fakeDb()
    await expect(updateSalesConfig(db as never, { staffDiscountLimitPct: 101 })).rejects.toThrow(
      /staffDiscountLimitPct/,
    )
    await expect(updateSalesConfig(db as never, { staffDiscountLimitPct: -1 })).rejects.toThrow(
      /staffDiscountLimitPct/,
    )
  })

  it('rejects a non-positive defaultUsdCadRate', async () => {
    const db = fakeDb()
    await expect(
      updateSalesConfig(db as never, { staffDiscountLimitPct: 10, defaultUsdCadRate: 0 }),
    ).rejects.toThrow(/defaultUsdCadRate/)
    await expect(
      updateSalesConfig(db as never, { staffDiscountLimitPct: 10, defaultUsdCadRate: -1.3 }),
    ).rejects.toThrow(/defaultUsdCadRate/)
  })
})
