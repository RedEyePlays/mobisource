import { describe, expect, it } from 'vitest'
import { SECTION_MIN_ROLE, canViewProfitReports, resolveSection } from './sectionRoles'

describe('Products replaces SKUs and Inventory', () => {
  it('the old skus and inventory section keys redirect to Products', () => {
    expect(resolveSection('skus')).toBe('products')
    expect(resolveSection('inventory')).toBe('products')
  })

  it('every other section key passes through unchanged', () => {
    for (const key of ['home', 'pos', 'products', 'count', 'receiving', 'teardownProfiles', 'reports']) {
      expect(resolveSection(key)).toBe(key)
    }
  })

  it('Products is open to staff — the page itself hides cost and editing', () => {
    expect(SECTION_MIN_ROLE.products).toBeUndefined()
  })
})

describe('Profit reports access (docs/SCHEMA.md §23)', () => {
  it('a staff account cannot open the Profit reports, nor the Reports section that holds them', () => {
    expect(canViewProfitReports('staff')).toBe(false)
    expect(SECTION_MIN_ROLE.reports).toBe('manager')
  })

  it('a signed-out or role-less account cannot open them', () => {
    expect(canViewProfitReports(null)).toBe(false)
  })

  it('manager and owner can', () => {
    expect(canViewProfitReports('manager')).toBe(true)
    expect(canViewProfitReports('owner')).toBe(true)
  })
})
