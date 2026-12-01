import { isAtLeast } from './AuthContext'
import type { Role } from './AuthContext'

/**
 * docs/SCHEMA.md §22 — the minimum role for each nav section that isn't
 * open to every signed-in role. App.tsx filters the nav with this and
 * bounces a demoted user out of a section they can no longer open.
 */
export const SECTION_MIN_ROLE: Partial<Record<string, Role>> = {
  teardownProfiles: 'manager', // catalog/config content adjacent to "SKUs: create and edit"
  phoneBatches: 'manager',
  receiving: 'manager',
  expenses: 'manager',
  reports: 'manager',
}

/** docs/SCHEMA.md §23 — the Profit reports read every cost collection; manager and owner only. */
export const PROFIT_REPORTS_MIN_ROLE: Role = 'manager'

export function canViewProfitReports(role: Role | null): boolean {
  return isAtLeast(role, PROFIT_REPORTS_MIN_ROLE) && isAtLeast(role, SECTION_MIN_ROLE.reports ?? 'staff')
}
