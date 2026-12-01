import { describe, expect, it } from 'vitest'
import { SECTION_MIN_ROLE, canViewProfitReports } from './sectionRoles'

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
